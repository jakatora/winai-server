import cron from 'node-cron';
import { db, todayKey } from '../db';
import { fetchTodayMatchList, analyzeOneMatch, MatchRow } from './ai';

// ─── Core analysis runner ─────────────────────────────────────────────────────

export async function runDailyAnalysis(): Promise<void> {
  const today = todayKey();
  const log = (msg: string) => console.log(`[Scheduler ${today}] ${msg}`);

  // Check if already running or done
  const existing = db.prepare(`SELECT status FROM daily_runs WHERE date = ?`).get(today) as { status: string } | undefined;
  if (existing?.status === 'running') { log('Already running, skipping.'); return; }
  if (existing?.status === 'done')    { log('Already done for today, skipping.'); return; }

  log('Starting daily analysis...');

  // Mark as running
  db.prepare(`
    INSERT INTO daily_runs (date, status, started_at)
    VALUES (?, 'running', datetime('now'))
    ON CONFLICT(date) DO UPDATE SET status='running', started_at=datetime('now')
  `).run(today);

  try {
    // Step 1: Fetch match list
    log('Fetching today match list from Betclic...');
    const matchList = await fetchTodayMatchList();

    if (matchList.length === 0) {
      log('No matches found for today.');
      db.prepare(`UPDATE daily_runs SET status='done', total_matches=0, completed_at=datetime('now') WHERE date=?`).run(today);
      return;
    }

    log(`Found ${matchList.length} matches. Saving to DB...`);

    // Save unanalyzed matches
    const insertMatch = db.prepare(`
      INSERT OR IGNORE INTO matches
        (id, date, match, team1, team2, league, sport, kickoff_time, analyzed, error)
      VALUES
        (@id, @date, @match, @team1, @team2, @league, @sport, @kickoff_time, @analyzed, @error)
    `);
    const insertMany = db.transaction((rows: typeof matchList) => {
      for (const r of rows) insertMatch.run(r);
    });
    insertMany(matchList);

    db.prepare(`UPDATE daily_runs SET total_matches=? WHERE date=?`).run(matchList.length, today);

    // Step 2: Analyze in parallel batches of 3
    log('Analyzing matches in batches of 3...');
    const updateMatch = db.prepare(`
      UPDATE matches SET
        analyzed=@analyzed, error=@error, confidence=@confidence,
        probs=@probs, recommendation=@recommendation, analysis=@analysis,
        key_stats=@key_stats, top_pick=@top_pick, top_pick_odds=@top_pick_odds,
        analyzed_ms=@analyzed_ms
      WHERE id=@id
    `);

    let done = 0;
    const CONCURRENCY = 3;

    for (let i = 0; i < matchList.length; i += CONCURRENCY) {
      const chunk = matchList.slice(i, i + CONCURRENCY);
      // Build full MatchRow objects for analysis
      const chunkRows: MatchRow[] = chunk.map(m => ({
        ...m,
        confidence: null, probs: null, recommendation: null,
        analysis: null, key_stats: null, top_pick: null,
        top_pick_odds: null, analyzed_ms: null,
      }));

      const settled = await Promise.allSettled(chunkRows.map(r => analyzeOneMatch(r)));

      for (const result of settled) {
        const row = result.status === 'fulfilled' ? result.value : chunkRows[settled.indexOf(result)];
        updateMatch.run({
          id:            row.id,
          analyzed:      row.analyzed,
          error:         row.error,
          confidence:    row.confidence,
          probs:         row.probs,
          recommendation: row.recommendation,
          analysis:      row.analysis,
          key_stats:     row.key_stats,
          top_pick:      row.top_pick,
          top_pick_odds: row.top_pick_odds,
          analyzed_ms:   row.analyzed_ms,
        });
        done++;
        db.prepare(`UPDATE daily_runs SET analyzed_matches=? WHERE date=?`).run(done, today);
        log(`  [${done}/${matchList.length}] ${row.match} — ${row.confidence ?? 'error'}`);
      }
    }

    log(`Analysis complete. ${done} matches analyzed.`);
    db.prepare(`UPDATE daily_runs SET status='done', completed_at=datetime('now') WHERE date=?`).run(today);

  } catch (err) {
    log(`ERROR: ${String(err)}`);
    db.prepare(`UPDATE daily_runs SET status='error' WHERE date=?`).run(today);
  }
}

// ─── Cron schedule: every day at 07:00 ────────────────────────────────────────

export function startScheduler(): void {
  console.log('[Scheduler] Starting cron — runs daily at 07:00');

  cron.schedule('0 7 * * *', () => {
    console.log('[Scheduler] Cron triggered');
    runDailyAnalysis().catch(e => console.error('[Scheduler] Error:', e));
  }, { timezone: 'Europe/Warsaw' });

  // Also run immediately if today has no data yet
  const today = todayKey();
  const run = db.prepare(`SELECT status FROM daily_runs WHERE date=?`).get(today) as { status: string } | undefined;
  if (!run || (run.status !== 'done' && run.status !== 'running')) {
    console.log('[Scheduler] No data for today yet — running analysis now...');
    setTimeout(() => runDailyAnalysis(), 2000); // small delay to let server start
  }
}
