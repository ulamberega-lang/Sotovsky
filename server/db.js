// SQLite schema and helpers. All Master Plan data is replaced/upserted by imports;
// Niv's decisions live in their own table and are never touched by an import.
const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
const db = new Database(DB_PATH);
// One file only when it is copied to Postgres (see snapshot.js).
db.pragma(process.env.DATABASE_URL ? 'journal_mode = DELETE' : 'journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT, client TEXT, responsible TEXT,
  start_date TEXT,
  active INTEGER DEFAULT 1,
  frozen INTEGER DEFAULT 0,
  fee_total REAL, left_to_invoice REAL, received_total REAL,
  first_seen_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS milestones (
  id TEXT PRIMARY KEY,            -- projectId|subcontract|stage
  project_id TEXT NOT NULL,
  subcontract TEXT, seq INTEGER, name TEXT,
  base_fee REAL, stage_pct REAL, invoiced_pct REAL,
  is_hourly INTEGER DEFAULT 0,
  responsible TEXT, mp_note TEXT,
  hours_alloc REAL, hours_actual REAL,
  present INTEGER DEFAULT 1,      -- 0 when missing from the latest stage import
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_ms_project ON milestones(project_id);
CREATE TABLE IF NOT EXISTS hours (
  project_id TEXT PRIMARY KEY, h7 REAL DEFAULT 0, h30 REAL DEFAULT 0, h_total REAL, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS hours_daily (
  project_id TEXT NOT NULL, day TEXT NOT NULL, hours REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_hd_project ON hours_daily(project_id, day);
CREATE TABLE IF NOT EXISTS invoices (
  run_no TEXT PRIMARY KEY, project_name TEXT, project_id TEXT,
  amount REAL, amount_vat REAL, submitted_at TEXT, client TEXT,
  description TEXT, contract TEXT, status TEXT, due_at TEXT, received REAL
);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  milestone_id TEXT NOT NULL,
  decision TEXT CHECK (decision IN ('submit','hold','defer')),
  pct REAL, defer_until TEXT, note TEXT,
  user_name TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_dec_ms ON decisions(milestone_id, id);
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY, display_name TEXT, pw_hash TEXT,
  role TEXT CHECK (role IN ('admin','editor','viewer'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS app_secrets (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS decisions_seen (username TEXT PRIMARY KEY, last_id INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')),
  kind TEXT, rows INTEGER, warnings TEXT, user_name TEXT
);
`);
// Columns added after the first release.
for (const [c, t] of [['status', 'TEXT'], ['status_by', 'TEXT'], ['status_at', 'TEXT']])
  if (!db.prepare('PRAGMA table_info(decisions)').all().some((x) => x.name === c)) db.exec(`ALTER TABLE decisions ADD COLUMN ${c} ${t}`);
if (!db.prepare('PRAGMA table_info(hours)').all().some((c) => c.name === 'h_total')) db.exec('ALTER TABLE hours ADD COLUMN h_total REAL');

const DEFAULT_SETTINGS = {
  weight7: '0.7',
  weight30: '0.3',
  hourlyMinAmount: '2000',
  newMonths: '3',
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = Number(r.value);
  return out;
}

require('./snapshot').watch(db);

module.exports = { db, getSettings };
