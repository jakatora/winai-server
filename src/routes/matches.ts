import { Router, Request, Response } from 'express';
import { db, todayKey, yesterdayKey } from '../db';
import { optionalAuth, requirePremium } from '../middleware/auth';
import { analyzeCustom } from '../services/ai';
import { runDailyAnalysis } from '../services/scheduler';
import { MatchRow } from '../services/ai';

const router = Router();

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseMatch(row: MatchRow, showPredictions: boolean) {
  const base = {
    id:          row.id,
    match:       row.match,
    team1:       row.team1,
    team2:       row.team2,
    league:      row.league,
    sport:       row.sport,
    kickoffTime: row.kickoff_time,
    analyzed:    row.analyzed === 1,
    error:       row.error === 1,
  };

  if (!showPredictions || !row.analyzed) {
    return { ...base, locked: !showPredictions };
  }

  return {
    ...base,
    locked:         false,
    confidence:     row.confidence,
    probs:          row.probs ? JSON.parse(row.probs) : [],
    recommendation: row.recommendation,
    analysis:       row.analysis,
    keyStats:       row.key_stats ? JSON.parse(row.key_stats) : [],
    topPick:        row.top_pick,
    topPickOdds:    row.top_pick_odds,
    analyzedMs:     row.analyzed_ms,
  };
}

// ─── GET /api/matches/today ────────────────────────────────────────────────────
// Premium → full predictions
// Free    → match list only, predictions locked

router.get('/today', optionalAuth, (req: Request, res: Response): void => {
  const today = todayKey();
  const isPremium = req.user?.isPremium ?? false;

  const rows = db.prepare(`
    SELECT * FROM matches WHERE date = ? ORDER BY kickoff_time ASC
  `).all(today) as MatchRow[];

  // Get daily run status
  const run = db.prepare(`SELECT * FROM daily_runs WHERE date=?`).get(today) as
    { status: string; total_matches: number; analyzed_matches: number; started_at: string; completed_at: string } | undefined;

  const matches = rows.map(r => parseMatch(r, isPremium));

  res.json({
    date:     today,
    isPremium,
    status:   run?.status ?? 'pending',
    total:    run?.total_matches ?? 0,
    analyzed: run?.analyzed_matches ?? 0,
    matches,
    // Free users see preview info
    ...(!isPremium && {
      premiumTeaser: {
        message: 'Wykup Premium aby zobaczyć pełne analizy i przewidywania',
        analyzedCount: rows.filter(r => r.analyzed).length,
        highConfCount: rows.filter(r => r.confidence === 'wysoka').length,
      },
    }),
  });
});

// ─── GET /api/matches/history ──────────────────────────────────────────────────
// ALL users see full predictions for PAST matches (yesterday and older)
// This is the free tier value: historical analysis

router.get('/history', optionalAuth, (req: Request, res: Response): void => {
  const yesterday = yesterdayKey();
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const offset = (page - 1) * limit;
  const sport = req.query.sport as string | undefined;

  let query = `SELECT * FROM matches WHERE date < ? AND analyzed = 1`;
  const params: unknown[] = [yesterday + 'T23:59:59', today_inclusive_cutoff()];

  // More precise: date <= yesterday
  query = `SELECT * FROM matches WHERE date <= ? AND analyzed = 1`;
  const whereParams: unknown[] = [yesterday];

  if (sport && sport !== 'all') {
    query += ` AND sport = ?`;
    whereParams.push(sport);
  }

  const total = (db.prepare(query.replace('SELECT *', 'SELECT COUNT(*)')).get(...whereParams) as { 'COUNT(*)': number })['COUNT(*)'];
  const rows = db.prepare(`${query} ORDER BY date DESC, kickoff_time ASC LIMIT ? OFFSET ?`).all(...whereParams, limit, offset) as MatchRow[];

  res.json({
    page, limit, total,
    totalPages: Math.ceil(total / limit),
    // History is always fully visible — this is the free tier reward
    matches: rows.map(r => parseMatch(r, true)),
  });
});

// Helper to avoid ReferenceError
function today_inclusive_cutoff() { return todayKey(); }

// ─── GET /api/matches/status ───────────────────────────────────────────────────

router.get('/status', (_req: Request, res: Response): void => {
  const today = todayKey();
  const run = db.prepare(`SELECT * FROM daily_runs WHERE date=?`).get(today) as Record<string, unknown> | undefined;
  res.json({ date: today, run: run ?? { status: 'pending' } });
});

// ─── POST /api/matches/analyze-custom — Premium only ──────────────────────────

router.post('/analyze-custom', requirePremium, async (req: Request, res: Response): Promise<void> => {
  const { team1, team2, sport, betId, betLabel, sportLabel } = req.body as {
    team1?: string; team2?: string; sport?: string;
    betId?: string; betLabel?: string; sportLabel?: string;
  };

  if (!team1?.trim() || !team2?.trim() || !sport || !betLabel || !sportLabel) {
    res.status(400).json({ error: 'Brakujące parametry analizy' }); return;
  }

  try {
    const result = await analyzeCustom(team1.trim(), team2.trim(), sport, betLabel, sportLabel);
    res.json(result);
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/matches/trigger — Admin: force re-run analysis ─────────────────

router.post('/trigger', (req: Request, res: Response): void => {
  const { secret } = req.body as { secret?: string };
  if (secret !== process.env.ADMIN_SECRET) {
    res.status(403).json({ error: 'Brak uprawnień' }); return;
  }

  // Force clear today's run so scheduler will re-run
  db.prepare(`DELETE FROM daily_runs WHERE date=?`).run(todayKey());
  db.prepare(`DELETE FROM matches WHERE date=?`).run(todayKey());

  res.json({ message: 'Analiza uruchomiona' });
  runDailyAnalysis().catch(e => console.error('[Trigger] Error:', e));
});

export default router;
