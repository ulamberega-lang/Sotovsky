// Keeps the SQLite file safe on hosts without a persistent disk (Render free plan).
// When DATABASE_URL (Postgres, e.g. Neon) is set, the whole SQLite file is stored there
// as one row: restored on startup, and saved again a few seconds after every change.
const fs = require('fs');
const { Pool } = require('pg');

const URL = process.env.DATABASE_URL;
let pool = null;

async function restore(dbPath) {
  if (!URL) return false;
  pool = new Pool({ connectionString: URL, max: 2 }); // TLS comes from ?sslmode=require in the URL
  await pool.query(`CREATE TABLE IF NOT EXISTS sqlite_snapshot (
    id INTEGER PRIMARY KEY, data BYTEA NOT NULL, saved_at TIMESTAMPTZ DEFAULT now())`);
  const { rows } = await pool.query('SELECT data, saved_at FROM sqlite_snapshot WHERE id = 1');
  if (rows.length) {
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
    fs.writeFileSync(dbPath, rows[0].data);
    console.log(`Restored database from Postgres snapshot (${rows[0].data.length} bytes, saved ${rows[0].saved_at.toISOString()})`);
  } else console.log('No Postgres snapshot yet: starting with an empty database');
  return true;
}

// Saves whenever SQLite reports new changes; checked every few seconds.
function watch(db, intervalMs = 3000) {
  if (!pool) return;
  let lastChanges = db.prepare('SELECT total_changes() n').get().n;
  let saving = false;
  const save = async (force) => {
    const n = db.prepare('SELECT total_changes() n').get().n;
    if (saving || (!force && n === lastChanges)) return;
    saving = true;
    try {
      const data = db.serialize();
      await pool.query(
        `INSERT INTO sqlite_snapshot(id, data, saved_at) VALUES (1, $1, now())
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, saved_at = now()`, [data]);
      lastChanges = n;
    } catch (e) {
      console.error('Snapshot save failed (will retry):', e.message);
    } finally {
      saving = false;
    }
  };
  setInterval(save, intervalMs).unref();
  const flush = async () => {
    for (let i = 0; saving && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
    await save(true);
    process.exit(0);
  };
  process.once('SIGTERM', flush);
  process.once('SIGINT', flush);
}

module.exports = { restore, watch };
