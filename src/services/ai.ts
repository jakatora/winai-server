import { db, todayKey } from '../db';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Prob {
  label: string;
  value: number;
  color: string;
}

export interface MatchRow {
  id: string;
  date: string;
  match: string;
  team1: string;
  team2: string;
  league: string;
  sport: string;
  kickoff_time: string;
  analyzed: number;
  error: number;
  confidence: string | null;
  probs: string | null;          // JSON
  recommendation: string | null;
  analysis: string | null;
  key_stats: string | null;      // JSON
  top_pick: string | null;
  top_pick_odds: string | null;
  analyzed_ms: number | null;
}

// ─── Claude API ───────────────────────────────────────────────────────────────

const API_KEY = process.env.ANTHROPIC_API_KEY;
if (!API_KEY) throw new Error('ANTHROPIC_API_KEY not set in .env');

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

let _todayStr: string | null = null;
let _todayDate: string | null = null;
const getTodayStr = () => {
  const k = new Date().toISOString().split('T')[0];
  if (_todayDate !== k) {
    _todayDate = k;
    _todayStr = new Date().toLocaleDateString('pl-PL', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });
  }
  return _todayStr!;
};

async function callClaude(prompt: string, maxTokens = 2000): Promise<string> {
  const MAX = 3;
  let lastErr = new Error('Unknown');
  for (let i = 0; i < MAX; i++) {
    if (i > 0) await sleep(1000 * 2 ** i);
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': API_KEY!,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: maxTokens,
          tools: [{ type: 'web_search_20250305', name: 'web_search' }],
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (res.status === 429 || res.status >= 500) { lastErr = new Error(`HTTP ${res.status}`); continue; }
      if (!res.ok) throw new Error(`API ${res.status}`);
      const data = await res.json() as { content?: Array<{ type: string; text?: string }> };
      return (data.content ?? []).filter(b => b.type === 'text').map(b => String(b.text ?? '')).join('\n');
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (lastErr.name === 'AbortError') throw lastErr;
    }
  }
  throw lastErr;
}

function extractJSON<T>(text: string): T | null {
  const fence = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (fence) { try { return JSON.parse(fence[1].trim()) as T; } catch {} }
  for (const [o, c] of [['[', ']'], ['{', '}']] as const) {
    const start = text.indexOf(o); if (start === -1) continue;
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (esc) { esc = false; continue; }
      if (ch === '\\') { if (inStr) esc = true; continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === o) depth++;
      else if (ch === c && --depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)) as T; } catch {} break;
      }
    }
  }
  return null;
}

function normalizeProbs(probs: Prob[]): Prob[] {
  if (!probs?.length) return probs;
  const cl = probs.map(p => ({ ...p, value: Math.max(1, Math.round(Number(p.value) || 0)) }));
  const total = cl.reduce((s, p) => s + p.value, 0);
  if (!total) return cl;
  const sc = cl.map(p => ({ ...p, value: Math.max(1, Math.round((p.value / total) * 100)) }));
  const drift = 100 - sc.reduce((s, p) => s + p.value, 0);
  if (drift) sc[0].value = Math.max(1, sc[0].value + drift);
  return sc;
}

const safeStr = (v: unknown, fb = '') =>
  typeof v === 'string' && v.trim() ? v.trim() : fb;

const sanitizeConf = (v: unknown) =>
  v === 'wysoka' || v === 'średnia' || v === 'niska' ? v : 'średnia';

const NO_DRAW = new Set(['tennis', 'basketball', 'volleyball']);

// ─── Fetch today's match list ──────────────────────────────────────────────────

export async function fetchTodayMatchList(): Promise<Omit<MatchRow, 'confidence' | 'probs' | 'recommendation' | 'analysis' | 'key_stats' | 'top_pick' | 'top_pick_odds' | 'analyzed_ms'>[]> {
  const today = todayKey();

  const text = await callClaude(`Dzisiaj jest ${getTodayStr()}.

Wyszukaj aktywnie na betclic.pl, flashscore.pl, sofascore.com, livescore.com
listę najważniejszych meczów zaplanowanych na DZISIAJ.

Szukaj w: Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League,
Europa League, Ekstraklasa, NBA, NHL, tenis ATP/WTA i inne popularne rozgrywki.

Odpowiedz TYLKO tablicą JSON:
[{"id":"m1","match":"Real Madrid vs Barcelona","team1":"Real Madrid","team2":"Barcelona","league":"La Liga","sport":"football","kickoffTime":"21:00"}]

Zasady: 8-20 meczów. sport: football|basketball|tennis|hockey|volleyball. Tylko DZISIAJ.`);

  const raw = extractJSON<Record<string, unknown>[]>(text);
  if (!Array.isArray(raw)) return [];

  return raw.map((m, i) => ({
    id:           `${today}_${safeStr(m.id, `m${i}`)}`,
    date:         today,
    match:        safeStr(m.match, `Mecz ${i + 1}`),
    team1:        safeStr(m.team1, '?'),
    team2:        safeStr(m.team2, '?'),
    league:       safeStr(m.league, 'Nieznana liga'),
    sport:        safeStr(m.sport, 'football'),
    kickoff_time: safeStr((m.kickoffTime ?? m.time) as unknown, '--:--'),
    analyzed:     0,
    error:        0,
  }));
}

// ─── Analyze single match ──────────────────────────────────────────────────────

export async function analyzeOneMatch(row: MatchRow): Promise<MatchRow> {
  const noRemis = NO_DRAW.has(row.sport);
  const startMs = Date.now();

  const probsTpl = noRemis
    ? `[{"label":"🏠 Wygrana ${row.team1}","value":52,"color":"#22c55e"},{"label":"✈️ Wygrana ${row.team2}","value":48,"color":"#ef4444"}]`
    : `[{"label":"🏠 Wygrana ${row.team1}","value":45,"color":"#22c55e"},{"label":"🤝 Remis","value":27,"color":"#f59e0b"},{"label":"✈️ Wygrana ${row.team2}","value":28,"color":"#ef4444"}]`;

  const text = await callClaude(`Dzisiaj jest ${getTodayStr()}.
Przeanalizuj mecz: ${row.match}
Liga: ${row.league} | Sport: ${row.sport}

Zadania (użyj web search):
1. Ostatnie 5 wyników obu drużyn
2. Bilans head-to-head (ostatnie 3-5 spotkań)
3. Forma, kontuzje, zawieszenia
4. Oblicz prawdopodobieństwa
5. Najlepszy typ zakładu

Odpowiedz TYLKO JSON:
{"probs":${probsTpl},"confidence":"wysoka","recommendation":"2-3 zdania po polsku","analysis":"3-4 zdania z danymi po polsku","keyStats":["stat1","stat2","stat3"],"topPick":"Wygrana ${row.team1}","topPickOdds":"1.85"}
WAŻNE: suma probs.value=100.${noRemis ? ' Tylko 2 elementy w probs.' : ''}`);

  const raw = extractJSON<Record<string, unknown>>(text);

  if (raw && Array.isArray(raw.probs) && (raw.probs as unknown[]).length >= 2) {
    return {
      ...row,
      analyzed:      1,
      error:         0,
      analyzed_ms:   Date.now() - startMs,
      confidence:    sanitizeConf(raw.confidence),
      probs:         JSON.stringify(normalizeProbs(raw.probs as Prob[])),
      recommendation: safeStr(raw.recommendation, 'Brak rekomendacji.'),
      analysis:      safeStr(raw.analysis, 'Brak analizy.'),
      key_stats:     JSON.stringify(Array.isArray(raw.keyStats) ? (raw.keyStats as unknown[]).map(String).slice(0, 4) : []),
      top_pick:      safeStr(raw.topPick, row.team1),
      top_pick_odds: safeStr(raw.topPickOdds),
    };
  }

  return {
    ...row, analyzed: 1, error: 1,
    analyzed_ms: Date.now() - startMs,
    confidence:  'niska',
    probs:       JSON.stringify(normalizeProbs(noRemis
      ? [{ label: `🏠 ${row.team1}`, value: 52, color: '#22c55e' },
         { label: `✈️ ${row.team2}`, value: 48, color: '#ef4444' }]
      : [{ label: `🏠 ${row.team1}`, value: 42, color: '#22c55e' },
         { label: '🤝 Remis',        value: 26, color: '#f59e0b' },
         { label: `✈️ ${row.team2}`, value: 32, color: '#ef4444' }])),
    recommendation: 'Brak wystarczających danych.',
    analysis:       'Nie udało się pobrać statystyk.',
    key_stats:      JSON.stringify([]),
    top_pick:       row.team1,
    top_pick_odds:  null,
  };
}

// ─── Ręczna analiza (tylko premium) ───────────────────────────────────────────

export async function analyzeCustom(
  team1: string, team2: string,
  sport: string, betLabel: string, sportLabel: string,
): Promise<Record<string, unknown>> {
  const noRemis = NO_DRAW.has(sport);
  const matchLabel = `${team1} vs ${team2}`;

  const probsTpl = noRemis
    ? `[{"label":"🏠 ${team1}","value":52,"color":"#22c55e"},{"label":"✈️ ${team2}","value":48,"color":"#ef4444"}]`
    : `[{"label":"🏠 ${team1}","value":45,"color":"#22c55e"},{"label":"🤝 Remis","value":27,"color":"#f59e0b"},{"label":"✈️ ${team2}","value":28,"color":"#ef4444"}]`;

  const text = await callClaude(`Dzisiaj jest ${getTodayStr()}.
Przeanalizuj: ${matchLabel}
Sport: ${sportLabel} | Typ zakładu: ${betLabel}

Zadania (użyj web search):
1. Ostatnie wyniki obu drużyn
2. Bilans head-to-head
3. Aktualna forma, kontuzje
4. Prawdopodobieństwo dla: ${betLabel}

Odpowiedz TYLKO JSON:
{"probs":${probsTpl},"confidence":"wysoka","recommendation":"2-3 zdania po polsku","analysis":"3-4 zdania z danymi","keyStats":["stat1","stat2","stat3"],"topPick":"Najlepsza opcja","topPickOdds":"kurs"}
WAŻNE: suma probs.value=100.${noRemis ? ' Tylko 2 elementy.' : ''}`);

  const raw = extractJSON<Record<string, unknown>>(text);
  const ok = raw && Array.isArray(raw.probs) && (raw.probs as unknown[]).length >= 2;

  return {
    match: matchLabel, team1, team2, sport, league: sportLabel,
    analyzed: true, error: !ok,
    probs: ok ? normalizeProbs(raw!.probs as Prob[]) : [],
    confidence:    sanitizeConf(raw?.confidence),
    recommendation: safeStr(raw?.recommendation),
    analysis:      safeStr(raw?.analysis),
    keyStats:      Array.isArray(raw?.keyStats) ? (raw.keyStats as unknown[]).map(String).slice(0, 4) : [],
    topPick:       safeStr(raw?.topPick, team1),
    topPickOdds:   safeStr(raw?.topPickOdds),
  };
}
