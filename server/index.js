// HTTP API + static frontend.
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, getSettings } = require('./db');
const { runImports, KINDS } = require('./importers');
const { buildBoard, projectDetail } = require('./board');

const PORT = process.env.PORT || 3000;
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET not set: sessions reset on every restart');

// ---- First admin from environment (only if no users yet) ----
if (db.prepare('SELECT COUNT(*) n FROM users').get().n === 0) {
  const u = process.env.ADMIN_USER, p = process.env.ADMIN_PASSWORD;
  if (u && p) {
    db.prepare('INSERT INTO users VALUES (?,?,?,?)').run(u, process.env.ADMIN_NAME || u, bcrypt.hashSync(p, 10), 'admin');
    console.log(`Created admin user "${u}"`);
  } else console.warn('No users exist. Set ADMIN_USER and ADMIN_PASSWORD to create the first admin.');
}

// ---- Signed session cookie (no session store needed) ----
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function setSession(res, username) {
  const exp = Date.now() + 30 * 24 * 3600 * 1000;
  const v = `${Buffer.from(username).toString('base64url')}.${exp}`;
  res.cookie('sid', `${v}.${sign(v)}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: exp - Date.now(),
  });
}
function readSession(req) {
  const c = req.cookies.sid;
  if (!c) return null;
  const i = c.lastIndexOf('.');
  const v = c.slice(0, i), sig = c.slice(i + 1);
  const expected = sign(v);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const [u64, exp] = v.split('.');
  if (Number(exp) < Date.now()) return null;
  return db.prepare('SELECT username, display_name, role FROM users WHERE username=?').get(Buffer.from(u64, 'base64url').toString());
}

const app = express();
app.set('trust proxy', 1); // Render terminates TLS: keeps https in generated links
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());

const auth = (roles) => (req, res, next) => {
  const u = readSession(req);
  if (!u) return res.status(401).json({ error: 'נדרשת התחברות' });
  if (roles && !roles.includes(u.role)) return res.status(403).json({ error: 'אין הרשאה' });
  req.user = u;
  next();
};
const canEdit = auth(['admin', 'editor']);
const adminOnly = auth(['admin']);

// Simple login throttle per IP.
const attempts = new Map();
app.post('/api/login', (req, res) => {
  const ip = req.ip;
  const a = attempts.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - a.t > 15 * 60 * 1000) { a.n = 0; a.t = Date.now(); }
  if (a.n >= 10) return res.status(429).json({ error: 'יותר מדי ניסיונות, נסו שוב בעוד רבע שעה' });
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(username || ''));
  if (!u || !bcrypt.compareSync(String(password || ''), u.pw_hash)) {
    a.n++; attempts.set(ip, a);
    return res.status(401).json({ error: 'שם משתמש או סיסמה שגויים' });
  }
  attempts.delete(ip);
  setSession(res, u.username);
  res.json({ username: u.username, displayName: u.display_name, role: u.role });
});
// ---- First-run setup: when no users exist, the first visitor creates the admin. ----
// Only once the database is kept in Postgres, so a restart cannot reopen it.
const setupReady = () => !!process.env.DATABASE_URL || process.env.NODE_ENV !== 'production';
const noUsers = () => db.prepare('SELECT COUNT(*) n FROM users').get().n === 0;
app.get('/api/setup', (req, res) => res.json({ needed: noUsers(), ready: setupReady() }));
app.post('/api/setup', (req, res) => {
  if (!noUsers()) return res.status(403).json({ error: 'כבר קיים משתמש מנהל' });
  if (!setupReady()) return res.status(400).json({ error: 'צריך קודם להגדיר DATABASE_URL ב-Render' });
  const { username, displayName, password } = req.body || {};
  const u = String(username || '').trim(), p = String(password || '');
  if (!u || p.length < 4) return res.status(400).json({ error: 'צריך שם משתמש וסיסמה של 4 תווים לפחות' });
  db.prepare('INSERT INTO users VALUES (?,?,?,?)').run(u, String(displayName || '').trim() || u, bcrypt.hashSync(p, 10), 'admin');
  console.log(`Created admin user "${u}" from the setup screen`);
  setSession(res, u);
  res.json({ username: u, displayName: String(displayName || '').trim() || u, role: 'admin' });
});
app.post('/api/logout', (req, res) => { res.clearCookie('sid'); res.json({ ok: true }); });
app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/api/me', auth(), (req, res) =>
  res.json({ username: req.user.username, displayName: req.user.display_name, role: req.user.role }));

app.get('/api/board', auth(), (req, res) => {
  const last = db.prepare('SELECT * FROM sync_log ORDER BY id DESC LIMIT 12').all();
  res.json({ cards: buildBoard(), settings: getSettings(), lastImports: last });
});

app.get('/api/projects/:id', auth(), (req, res) => {
  const d = projectDetail(req.params.id);
  if (!d) return res.status(404).json({ error: 'פרויקט לא נמצא' });
  res.json(d);
});

// ---- Niv's decisions: full log (newest first) and calendar of deferrals ----
const DECISION_SQL = `SELECT d.id, d.milestone_id, d.decision, d.pct, d.defer_until, d.note, d.user_name, d.created_at, d.status, d.status_by, d.status_at,
    m.project_id, m.subcontract, m.name AS stage, m.base_fee, m.stage_pct, m.invoiced_pct, m.is_hourly,
    p.name AS project_name, p.client,
    (SELECT MAX(id) FROM decisions WHERE milestone_id = d.milestone_id) = d.id AS is_latest
  FROM decisions d LEFT JOIN milestones m ON m.id = d.milestone_id LEFT JOIN projects p ON p.id = m.project_id`;
app.get('/api/decisions', auth(), (req, res) => {
  const rows = db.prepare(`${DECISION_SQL} ORDER BY d.id DESC LIMIT 2000`).all();
  const seen = db.prepare('SELECT last_id FROM decisions_seen WHERE username=?').get(req.user.username)?.last_id || 0;
  res.json({ rows, seen });
});
app.get('/api/decisions/unseen', auth(), (req, res) => {
  const seen = db.prepare('SELECT last_id FROM decisions_seen WHERE username=?').get(req.user.username)?.last_id || 0;
  res.json({ count: db.prepare('SELECT COUNT(*) n FROM decisions WHERE id > ? AND user_name != ?').get(seen, req.user.display_name).n });
});
// Mark an item done or deleted (hidden), or restore it (status null). Nothing is erased.
app.post('/api/decisions/:id/status', canEdit, (req, res) => {
  const st = req.body?.status ?? null;
  if (![null, 'done', 'deleted'].includes(st)) return res.status(400).json({ error: 'סטטוס לא תקין' });
  const r = db.prepare("UPDATE decisions SET status=?, status_by=?, status_at=datetime('now') WHERE id=?")
    .run(st, st ? req.user.display_name : null, Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'לא נמצא' });
  res.json({ ok: true });
});
app.post('/api/decisions/seen', auth(), (req, res) => {
  const max = db.prepare('SELECT MAX(id) m FROM decisions').get().m || 0;
  db.prepare('INSERT INTO decisions_seen(username,last_id) VALUES (?,?) ON CONFLICT(username) DO UPDATE SET last_id=excluded.last_id').run(req.user.username, max);
  res.json({ ok: true });
});
// Milestones whose latest decision is "defer", grouped by the date they were deferred to.
app.get('/api/calendar', auth(), (req, res) => {
  const rows = db.prepare(`${DECISION_SQL} WHERE d.decision='defer' AND d.status IS NULL ORDER BY d.defer_until, p.name`).all().filter((r) => r.is_latest);
  res.json({ rows });
});

app.post('/api/milestones/:id/decision', canEdit, (req, res) => {
  const ms = db.prepare('SELECT id FROM milestones WHERE id=?').get(req.params.id);
  if (!ms) return res.status(404).json({ error: 'אבן דרך לא נמצאה' });
  const { decision, pct, deferUntil, note } = req.body || {};
  if (!['submit', 'hold', 'defer'].includes(decision)) return res.status(400).json({ error: 'החלטה לא תקינה' });
  const p = decision === 'submit' ? Number(pct) : null;
  if (decision === 'submit' && !(p >= 0 && p <= 100)) return res.status(400).json({ error: 'אחוז חייב להיות בין 0 ל-100' });
  if (decision === 'defer' && !/^\d{4}-\d{2}-\d{2}$/.test(String(deferUntil || ''))) return res.status(400).json({ error: 'חסר תאריך דחייה' });
  db.prepare('INSERT INTO decisions(milestone_id,decision,pct,defer_until,note,user_name) VALUES (?,?,?,?,?,?)')
    .run(ms.id, decision, p, decision === 'defer' ? deferUntil : null, String(note || '').slice(0, 2000) || null, req.user.display_name);
  res.json({ ok: true });
});

// ---- Admin: imports, settings, users ----
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
// Bulk load of already-parsed Master Plan tables (gzip JSON: {table: {cols, rows}}), for a first load
// prepared from the same Excel files. Replaces only Master Plan tables; users, decisions and settings stay.
const TABLES = ['projects', 'milestones', 'hours', 'hours_daily', 'invoices'];
app.post('/api/import-tables', adminOnly, express.raw({ type: 'application/gzip', limit: '10mb' }), (req, res) => {
  let data;
  try { data = JSON.parse(require('zlib').gunzipSync(req.body).toString()); }
  catch (e) { return res.status(400).json({ error: 'קובץ לא תקין' }); }
  const counts = {};
  db.transaction(() => {
    for (const t of TABLES) {
      const d = data[t];
      if (!d) continue;
      const known = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
      if (!d.cols.every((c) => known.has(c))) throw new Error(`עמודה לא מוכרת בטבלה ${t}`);
      db.prepare(`DELETE FROM ${t}`).run();
      const ins = db.prepare(`INSERT INTO ${t}(${d.cols.join(',')}) VALUES (${d.cols.map(() => '?').join(',')})`);
      for (const r of d.rows) ins.run(r);
      counts[t] = d.rows.length;
    }
    const log = db.prepare('INSERT INTO sync_log(kind,rows,warnings,user_name) VALUES (?,?,?,?)');
    for (const l of data.log || []) log.run(l.kind, l.rows, l.warnings, req.user.display_name);
  })();
  res.json({ ok: true, counts });
});

// ---- Automatic upload from the office PC ----
// An admin downloads a small Windows script with its own key; only the key's hash is stored.
// The key can only run imports. Making a new script replaces the old key.
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
function importAuth(req, res, next) {
  const key = req.get('x-upload-key');
  if (!key) return adminOnly(req, res, next);
  const row = db.prepare("SELECT value FROM app_secrets WHERE key='uploadKeyHash'").get();
  const a = Buffer.from(sha(key)), b = Buffer.from(row?.value || '');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'מפתח העלאה שגוי' });
  req.user = { display_name: 'העלאה אוטומטית', role: 'admin' };
  next();
}
const UPLOAD_FILES = { stages: 'MP_stages.xls', projects: 'MP_projects.xlsx', pmProjects: 'MP_pm_projects.xlsx',
  hoursTotal: 'MP_hours_total.xls', hoursDetail: 'MP_hours_detail.xls', invoices: 'MP_invoices.xlsx' };
app.post('/api/upload-script', adminOnly, (req, res) => {
  const key = crypto.randomBytes(24).toString('base64url');
  db.prepare("INSERT INTO app_secrets(key,value) VALUES ('uploadKeyHash',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(sha(key));
  const url = `${req.protocol}://${req.get('host')}/api/import`;
  const lines = [
    '@echo off', 'setlocal EnableDelayedExpansion', 'chcp 65001 >nul',
    'rem Uploads the Master Plan exports from Documents to the milestone tracker.',
    'rem First run (from anywhere): installs itself and schedules a daily run at 13:00.',
    `set "KEY=${key}"`, `set "URL=${url}"`,
    'set "D=%USERPROFILE%\\Documents"', 'set "HOME_BAT=%LOCALAPPDATA%\\niv-upload.bat"', 'set "LOG=%LOCALAPPDATA%\\niv-upload.log"',
    'if /i not "%~f0"=="%HOME_BAT%" (',
    '  copy /y "%~f0" "%HOME_BAT%" >nul',
    '  schtasks /create /f /tn "Niv tracker upload" /sc daily /st 13:00 /tr "\\"%HOME_BAT%\\"" >nul',
    '  echo Installed: uploads every day at 13:00.',
    ')',
    'set "ARGS="',
    ...Object.entries(UPLOAD_FILES).map(([k, f]) => `if exist "%D%\\${f}" set ARGS=!ARGS! -F "${k}=@%D%\\${f}"`),
    'if not defined ARGS ( echo %date% %time% no files found>>"%LOG%" & exit /b 1 )',
    'echo %date% %time%>>"%LOG%"',
    'curl.exe -s -S --max-time 300 --retry 3 --retry-delay 60 -H "X-Upload-Key: %KEY%" !ARGS! "%URL%">>"%LOG%" 2>&1',
    'echo.>>"%LOG%"',
    'echo Upload done. Log: %LOG%',
    'if /i not "%~f0"=="%HOME_BAT%" pause',
  ];
  res.set('Content-Type', 'application/octet-stream');
  res.set('Content-Disposition', 'attachment; filename="niv-upload.bat"');
  res.send(lines.join('\r\n') + '\r\n');
});

app.post('/api/import', importAuth, upload.fields(Object.keys(KINDS).map((name) => ({ name, maxCount: 1 }))), (req, res) => {
  const files = {};
  for (const [k, arr] of Object.entries(req.files || {})) files[k] = arr[0].buffer;
  if (!Object.keys(files).length) return res.status(400).json({ error: 'לא נבחרו קבצים' });
  res.json({ results: runImports(files, req.user.display_name) });
});

app.put('/api/settings', adminOnly, (req, res) => {
  const allowed = ['weight7', 'weight30', 'hourlyMinAmount', 'newMonths'];
  const up = db.prepare('UPDATE settings SET value=? WHERE key=?');
  for (const k of allowed) {
    if (req.body?.[k] === undefined) continue;
    const n = Number(req.body[k]);
    if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: `ערך לא תקין: ${k}` });
    up.run(String(n), k);
  }
  res.json(getSettings());
});

app.get('/api/users', adminOnly, (req, res) =>
  res.json(db.prepare('SELECT username, display_name, role FROM users').all()));
app.post('/api/users', adminOnly, (req, res) => {
  const { username, displayName, password, role } = req.body || {};
  if (!username || !password || String(password).length < 8) return res.status(400).json({ error: 'נדרש שם משתמש וסיסמה של 8 תווים לפחות' });
  if (!['admin', 'editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'תפקיד לא תקין' });
  db.prepare(`INSERT INTO users VALUES (?,?,?,?) ON CONFLICT(username) DO UPDATE SET display_name=excluded.display_name, pw_hash=excluded.pw_hash, role=excluded.role`)
    .run(String(username), String(displayName || username), bcrypt.hashSync(String(password), 10), role);
  res.json({ ok: true });
});
app.delete('/api/users/:u', adminOnly, (req, res) => {
  if (req.params.u === req.user.username) return res.status(400).json({ error: 'אי אפשר למחוק את עצמך' });
  db.prepare('DELETE FROM users WHERE username=?').run(req.params.u);
  res.json({ ok: true });
});

// ---- Frontend ----
const dist = path.join(__dirname, '..', 'web', 'dist');
app.use(express.static(dist));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));

app.listen(PORT, () => console.log(`Listening on :${PORT}`));

// ---- Keep-alive: Render's free plan sleeps after 15 idle minutes. ----
// Calling our own public address counts as outside traffic, so the service stays up.
const SELF_URL = process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL;
if (SELF_URL && process.env.KEEPALIVE !== 'off') {
  setInterval(() => {
    fetch(`${SELF_URL}/api/health`).catch((e) => console.warn('Keep-alive ping failed:', e.message));
  }, 10 * 60 * 1000);
  console.log(`Keep-alive ping every 10 minutes to ${SELF_URL}/api/health`);
}
