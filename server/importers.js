// Parsers for the Excel files exported from Master Plan.
// Each export has a title row or two above the header row, so we locate the
// header row by looking for a known column name.
const XLSX = require('xlsx');
const { db } = require('./db');

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const nowIso = () => new Date().toISOString();

function readRows(buffer, headerHint) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const title = grid.slice(0, 3).flat().filter(Boolean).map(norm).join(' ');
  const hIdx = grid.findIndex((r) => r.some((c) => norm(c) === headerHint));
  if (hIdx < 0) throw new Error(`לא נמצאה שורת כותרות (חיפשתי "${headerHint}")`);
  const headers = grid[hIdx].map(norm);
  const rows = [];
  for (const r of grid.slice(hIdx + 1)) {
    if (!r || r.every((c) => c === null || c === '')) continue;
    const o = {};
    headers.forEach((h, i) => { if (h) o[h] = r[i]; });
    rows.push(o);
  }
  return { title, rows };
}

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[₪,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
// Project numbers look like 1214, 1035-1, 00001. Total/footer rows are skipped.
const pid = (v) => { const s = norm(v); return /^\d[\w-]*$/.test(s) ? s : ''; };
const isoDate = (v) => {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const m = String(v).match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return norm(v).slice(0, 10);
};
// "47:05" -> 47.083
const hoursVal = (v) => {
  if (v === null || v === undefined) return 0;
  const m = String(v).match(/^(\d+):(\d{2})$/);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  return num(v) || 0;
};

// ---- Stage report: "דו"ח תקצוב שעות לשלבים בתתי חוזים" ----
function importStages(buffer) {
  const { rows } = readRows(buffer, 'שלב');
  const warnings = [];
  const seqBySub = new Map();
  const seen = new Set();
  const t = nowIso();

  const upProject = db.prepare(`INSERT INTO projects(id,name,client,responsible,updated_at)
    VALUES (@id,@name,@client,@responsible,@t)
    ON CONFLICT(id) DO UPDATE SET name=COALESCE(excluded.name,name),
      client=COALESCE(projects.client, excluded.client),
      responsible=COALESCE(excluded.responsible,responsible), updated_at=excluded.updated_at`);
  const upMs = db.prepare(`INSERT INTO milestones(id,project_id,subcontract,seq,name,base_fee,stage_pct,invoiced_pct,is_hourly,responsible,mp_note,hours_alloc,hours_actual,present,updated_at)
    VALUES (@id,@project_id,@subcontract,@seq,@name,@base_fee,@stage_pct,@invoiced_pct,@is_hourly,@responsible,@mp_note,@hours_alloc,@hours_actual,1,@t)
    ON CONFLICT(id) DO UPDATE SET subcontract=excluded.subcontract, seq=excluded.seq, name=excluded.name,
      base_fee=excluded.base_fee, stage_pct=excluded.stage_pct, invoiced_pct=excluded.invoiced_pct,
      is_hourly=excluded.is_hourly, responsible=COALESCE(excluded.responsible,responsible), mp_note=COALESCE(excluded.mp_note,mp_note),
      hours_alloc=excluded.hours_alloc, hours_actual=excluded.hours_actual,
      present=1, updated_at=excluded.updated_at`);

  const tx = db.transaction(() => {
    for (const r of rows) {
      const projectId = pid(r['מספר פרויקט']);
      const stage = norm(r['שלב']);
      if (!projectId || !stage) continue;
      const sub = norm(r['תת חוזה']) || '—';
      const subKey = `${projectId}|${sub}`;
      const seq = (seqBySub.get(subKey) || 0) + 1;
      seqBySub.set(subKey, seq);
      let id = `${subKey}|${stage}`;
      if (seen.has(id)) id = `${id}#${seq}`;
      seen.add(id);
      upProject.run({
        id: projectId, name: norm(r['שם פרוייקט'] ?? r['שם פרויקט']) || null,
        client: norm(r['לקוח שם חברה'] ?? r['לקוח']) || null,
        responsible: norm(r['עובד אחראי']) || null, t,
      });
      upMs.run({
        id, project_id: projectId, subcontract: sub, seq, name: stage,
        base_fee: num(r['שכ"ט בסיס']), stage_pct: num(r['אחוז שלבי']),
        invoiced_pct: num(r['אחוז חשבונות']) ?? 0,
        is_hourly: stage.includes('תת חוזה שעות') ? 1 : 0,
        responsible: norm(r['עובד אחראי']) || null,
        mp_note: norm(r['הערות ניב']) || null,
        hours_alloc: num(r['הקצאת שעות']), hours_actual: num(r['שעות בפועל']), t,
      });
    }
    // Stages that disappeared from Master Plan are hidden, not deleted (decisions keep their link).
    const all = db.prepare('SELECT id FROM milestones WHERE present=1').all();
    const hide = db.prepare('UPDATE milestones SET present=0 WHERE id=?');
    let hidden = 0;
    for (const { id } of all) if (!seen.has(id)) { hide.run(id); hidden++; }
    if (hidden) warnings.push(`${hidden} שלבים שלא הופיעו בקובץ הוסתרו`);
  });
  tx();
  return { rows: seen.size, warnings };
}

// ---- Business projects list: "פרויקטים עסקיים - רשימת פרויקטים עסקיים" ----
function importBusinessProjects(buffer) {
  const { rows } = readRows(buffer, 'יתרה להגשה');
  const t = nowIso();
  const up = db.prepare(`INSERT INTO projects(id,name,client,responsible,start_date,active,fee_total,left_to_invoice,received_total,updated_at)
    VALUES (@id,@name,@client,@responsible,@start,@active,@fee,@left,@recv,@t)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, client=excluded.client,
      responsible=COALESCE(excluded.responsible,responsible), start_date=excluded.start_date,
      active=excluded.active, fee_total=excluded.fee_total, left_to_invoice=excluded.left_to_invoice,
      received_total=excluded.received_total, updated_at=excluded.updated_at`);
  let n = 0;
  db.transaction(() => {
    // The business list holds the active projects; anything not in it is treated as inactive.
    db.prepare('UPDATE projects SET active=0').run();
    for (const r of rows) {
      const id = pid(r["מס' פרויקט"]);
      if (!id) continue;
      up.run({
        id, name: norm(r['שם פרויקט']), client: norm(r['לקוח ראשי']) || null,
        responsible: norm(r['עובד אחראי']) || null, start: isoDate(r['ת.התחלה']),
        active: r['פעיל'] === false || r['פעיל'] === 0 ? 0 : 1,
        fee: num(r['סכום שכ"ט']), left: num(r['יתרה להגשה']), recv: num(r['תקבולים']), t,
      });
      n++;
    }
  })();
  return { rows: n, warnings: [] };
}

// ---- Project-management list (has "מוקפא" status) ----
function importPmProjects(buffer) {
  const { rows } = readRows(buffer, 'סטטוס משני');
  const upd = db.prepare('UPDATE projects SET frozen=@frozen, start_date=COALESCE(start_date,@start) WHERE id=@id');
  let n = 0;
  db.transaction(() => {
    for (const r of rows) {
      const id = pid(r["מס' פרויקט"]);
      if (!id) continue;
      n += upd.run({ id, frozen: norm(r['סטטוס']) === 'מוקפא' ? 1 : 0, start: isoDate(r['ת.התחלה']) }).changes;
    }
  })();
  return { rows: n, warnings: [] };
}

// ---- Hours summary per project, for a period (7 or 30 days) ----
// period: 7, 30, or 'total' (the same report run from the earliest date to today).
function importHours(buffer, period) {
  const { rows } = readRows(buffer, "מס' פרויקט");
  const col = period === 7 ? 'h7' : period === 30 ? 'h30' : 'h_total';
  const t = nowIso();
  const known = new Set(db.prepare('SELECT id FROM projects').all().map((r) => r.id));
  const warnings = [];
  db.transaction(() => {
    db.prepare(`UPDATE hours SET ${col}=0`).run();
    const up = db.prepare(`INSERT INTO hours(project_id,${col},updated_at) VALUES (?,?,?)
      ON CONFLICT(project_id) DO UPDATE SET ${col}=excluded.${col}, updated_at=excluded.updated_at`);
    for (const r of rows) {
      const id = pid(r["מס' פרויקט"]);
      if (!id) continue;
      if (!known.has(id)) warnings.push(`שעות לפרויקט ${id} שלא נמצא ברשימת הפרויקטים`);
      up.run(id, hoursVal(r['שעות']), t);
    }
  })();
  return { rows: rows.length, warnings };
}

// ---- Detailed hours: "דוח שעות עבודה" > "סיכום שעות לפרויקט מפורט לעובדים" ----
// Not a flat table: a "פרויקט:" line ("<name> <number>"), then employee blocks with
// date / stage / description / hours rows and subtotal lines. We keep one row per entry.
function importHoursDetail(buffer, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true });
  const entries = [];
  let project = null;
  for (const r of grid) {
    const cells = (r || []).filter((c) => c !== null && norm(c) !== '');
    if (!cells.length) continue;
    const strs = cells.map((c) => (c instanceof Date ? c : norm(c)));
    if (strs.includes('פרויקט:')) {
      const name = strs.find((c) => typeof c === 'string' && c !== 'פרויקט:') || '';
      const m = name.match(/(\d[\w-]*)$/);
      project = m ? m[1] : null;
      continue;
    }
    if (!project) continue;
    const dateCell = cells.find((c) => c instanceof Date || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(norm(c)));
    const hoursCell = strs.find((c) => typeof c === 'string' && /^\d+:\d{2}$/.test(c));
    if (!dateCell || !hoursCell) continue; // headers, subtotals, wrapped description lines
    entries.push([project, isoDate(dateCell), hoursVal(hoursCell)]);
  }
  if (!entries.length) throw new Error('לא נמצאו דיווחי שעות בקובץ. האם זה "סיכום שעות לפרויקט מפורט לעובדים"?');
  const known = new Set(db.prepare('SELECT id FROM projects').all().map((r) => r.id));
  const unknown = new Set(entries.map((e) => e[0]).filter((id) => !known.has(id)));
  const d7 = new Date(today); d7.setDate(d7.getDate() - 6);
  const d30 = new Date(today); d30.setDate(d30.getDate() - 29);
  const t = nowIso();
  db.transaction(() => {
    db.prepare('DELETE FROM hours_daily').run();
    const ins = db.prepare('INSERT INTO hours_daily(project_id,day,hours) VALUES (?,?,?)');
    for (const e of entries) ins.run(...e);
    // Keep the 7/30-day totals in the hours table so the board and sort stay the same.
    db.prepare('UPDATE hours SET h7=0, h30=0').run();
    db.prepare(`INSERT INTO hours(project_id,h7,h30,updated_at)
      SELECT project_id, SUM(CASE WHEN day>=? THEN hours ELSE 0 END), SUM(CASE WHEN day>=? THEN hours ELSE 0 END), ?
      FROM hours_daily WHERE true GROUP BY project_id
      ON CONFLICT(project_id) DO UPDATE SET h7=excluded.h7, h30=excluded.h30, updated_at=excluded.updated_at`)
      .run(d7.toISOString().slice(0, 10), d30.toISOString().slice(0, 10), t);
  })();
  const warnings = [];
  if (unknown.size) warnings.push(`שעות ל-${unknown.size} פרויקטים שלא נמצאו ברשימת הפרויקטים`);
  return { rows: entries.length, warnings };
}

// ---- Invoice list: "חשבונות - רשימת חשבונות" ----
function importInvoices(buffer) {
  const { rows } = readRows(buffer, 'מס\' רץ');
  // The "פרויקט" column is "<project name> <project number>": take the trailing number,
  // and fall back to a normalized name match.
  const clean = (s) => norm(s).replace(/["'״׳]/g, '').replace(/וו/g, 'ו').replace(/יי/g, 'י');
  const ids = new Set(db.prepare('SELECT id FROM projects').all().map((p) => p.id));
  const nameMap = new Map(db.prepare('SELECT id,name FROM projects').all().map((p) => [clean(p.name), p.id]));
  const byName = {
    get(cleaned, raw) {
      const m = norm(raw).match(/\s(\S+)$/);
      if (m && ids.has(m[1])) return m[1];
      return nameMap.get(cleaned);
    },
  };
  const warnings = [];
  let unmatched = 0;
  db.transaction(() => {
    db.prepare('DELETE FROM invoices').run();
    const ins = db.prepare(`INSERT OR REPLACE INTO invoices VALUES (@run,@pname,@pid,@amt,@vat,@sub,@client,@desc,@contract,@status,@due,@recv)`);
    for (const r of rows) {
      const run = norm(r["מס' רץ"]);
      if (!run) continue;
      const pname = norm(r['פרויקט']);
      const projectId = byName.get(clean(pname), pname) || null;
      if (!projectId) unmatched++;
      ins.run({
        run, pname, pid: projectId, amt: num(r['סכום לתשלום']), vat: num(r['כולל מע"מ']),
        sub: isoDate(r['ת.הגשה']), client: norm(r['לקוח לחשבון']) || null,
        desc: norm(r['תיאור']) || null, contract: norm(r['חוזה']) || null,
        status: norm(r['סטטוס']) || null, due: isoDate(r['ת.צ. לגביה']), recv: num(r['נתקבל']) || 0,
      });
    }
  })();
  if (unmatched) warnings.push(`${unmatched} חשבונות לא שויכו לפרויקט לפי שם`);
  return { rows: rows.length, warnings };
}

const KINDS = {
  stages: { label: 'דוח שלבים בתתי חוזים', fn: importStages },
  projects: { label: 'פרויקטים עסקיים', fn: importBusinessProjects },
  pmProjects: { label: 'ניהול פרויקטים (סטטוס)', fn: importPmProjects },
  hours7: { label: 'שעות 7 ימים', fn: (b) => importHours(b, 7) },
  hours30: { label: 'שעות 30 יום', fn: (b) => importHours(b, 30) },
  hoursTotal: { label: 'שעות מתחילת הפרויקט', fn: (b) => importHours(b, 'total') },
  hoursDetail: { label: 'דיווחי שעות מפורטים', fn: (b) => importHoursDetail(b) },
  invoices: { label: 'רשימת חשבונות', fn: importInvoices },
};
// Order matters: projects first so later files can match against them.
const ORDER = ['projects', 'pmProjects', 'stages', 'hours7', 'hours30', 'hoursDetail', 'hoursTotal', 'invoices'];

function runImports(files, userName) {
  const results = [];
  const log = db.prepare('INSERT INTO sync_log(kind,rows,warnings,user_name) VALUES (?,?,?,?)');
  for (const kind of ORDER) {
    const f = files[kind];
    if (!f) continue;
    try {
      const r = KINDS[kind].fn(f);
      log.run(kind, r.rows, JSON.stringify(r.warnings.slice(0, 50)), userName);
      results.push({ kind, label: KINDS[kind].label, ok: true, ...r });
    } catch (e) {
      log.run(kind, 0, JSON.stringify([String(e.message)]), userName);
      results.push({ kind, label: KINDS[kind].label, ok: false, error: e.message });
    }
  }
  return results;
}

module.exports = { importHoursDetail, runImports, KINDS, ORDER };
