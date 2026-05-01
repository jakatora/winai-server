import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const DB_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

const DB_PATH = path.join(DB_DIR, 'winai.db');
export const db = new Database(DB_PATH);

// Performance pragmas
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

// ─── Schema ────────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    email       TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    password    TEXT    NOT NULL,
    is_premium  INTEGER NOT NULL DEFAULT 0,
    premium_until TEXT,                          -- ISO date "2025-12-31"
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS matches (
    id            TEXT    PRIMARY KEY,            -- "2025-05-01_m1"
    date          TEXT    NOT NULL,               -- "YYYY-MM-DD"
    match         TEXT    NOT NULL,
    team1         TEXT    NOT NULL,
    team2         TEXT    NOT NULL,
    league        TEXT    NOT NULL DEFAULT '',
    sport         TEXT    NOT NULL DEFAULT 'football',
    kickoff_time  TEXT    NOT NULL DEFAULT '--:--',
    analyzed      INTEGER NOT NULL DEFAULT 0,
    error         INTEGER NOT NULL DEFAULT 0,
    confidence    TEXT,
    probs         TEXT,                           -- JSON string
    recommendation TEXT,
    analysis      TEXT,
    key_stats     TEXT,                           -- JSON string
    top_pick      TEXT,
    top_pick_odds TEXT,
    analyzed_ms   INTEGER,                        -- duration in ms
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS daily_runs (
    date          TEXT    PRIMARY KEY,            -- "YYYY-MM-DD"
    status        TEXT    NOT NULL DEFAULT 'pending',  -- pending|running|done|error
    total_matches INTEGER NOT NULL DEFAULT 0,
    analyzed_matches INTEGER NOT NULL DEFAULT 0,
    started_at    TEXT,
    completed_at  TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_matches_date ON matches(date);
  CREATE INDEX IF NOT EXISTS idx_matches_date_analyzed ON matches(date, analyzed);
`);

// ─── Helpers ──────────────────────────────────────────────────────────────────

export const todayKey = () => new Date().toISOString().split('T')[0];

export const yesterdayKey = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().split('T')[0];
};

console.log(`[DB] Connected → ${DB_PATH}`);
