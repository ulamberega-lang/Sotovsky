// Builds the main list: groups, sort order, and the relevant milestone per sub-contract.
const { db, getSettings } = require('./db');

const DONE = 0.999; // invoiced_pct at or above this counts as fully submitted

function latestDecisions() {
  const rows = db.prepare(`SELECT d.* FROM decisions d
    JOIN (SELECT milestone_id, MAX(id) mid FROM decisions GROUP BY milestone_id) x ON x.mid=d.id`).all();
  return new Map(rows.map((r) => [r.milestone_id, r]));
}

function submitStatus(m) {
  const p = m.invoiced_pct || 0;
  if (p >= DONE) return 'submitted';
  if (p > 0) return 'partial';
  return 'none';
}

// Last submitted invoice per project (drafts "ביצירה" excluded) and the hours reported
// after that date. If the invoice is older than the hours file, hoursSinceFrom says from
// which date the count starts, so the number is a minimum.
function lastInvoiceInfo() {
  const last = new Map(db.prepare(`SELECT project_id, MAX(submitted_at) d FROM invoices
    WHERE project_id IS NOT NULL AND submitted_at IS NOT NULL AND COALESCE(status,'')<>'ביצירה'
    GROUP BY project_id`).all().map((r) => [r.project_id, r.d]));
  const first = db.prepare('SELECT MIN(day) d FROM hours_daily').get().d;
  const sumAfter = db.prepare('SELECT COALESCE(SUM(hours),0) h FROM hours_daily WHERE project_id=? AND day>?');
  const sumAll = db.prepare('SELECT COALESCE(SUM(hours),0) h FROM hours_daily WHERE project_id=?');
  return (id) => {
    const d = last.get(id) || null;
    if (!first) return { lastInvoiceDate: d, hoursSinceInvoice: null, hoursSinceFrom: null };
    if (d && d >= first) return { lastInvoiceDate: d, hoursSinceInvoice: sumAfter.get(id, d).h, hoursSinceFrom: null };
    return { lastInvoiceDate: d, hoursSinceInvoice: sumAll.get(id).h, hoursSinceFrom: first };
  };
}

function buildBoard({ today = new Date().toISOString().slice(0, 10) } = {}) {
  const s = getSettings();
  const projects = db.prepare('SELECT * FROM projects').all();
  const ms = db.prepare('SELECT * FROM milestones WHERE present=1 ORDER BY project_id, subcontract, seq').all();
  const hours = new Map(db.prepare('SELECT * FROM hours').all().map((h) => [h.project_id, h]));
  const inv = db.prepare(`SELECT project_id, COUNT(*) n, SUM(amount) amt, SUM(received) recv
    FROM invoices WHERE status='הוגש' AND project_id IS NOT NULL AND received < amount - 1 GROUP BY project_id`).all();
  const openInv = new Map(inv.map((r) => [r.project_id, r]));
  const dec = latestDecisions();
  const lastInv = lastInvoiceInfo();

  const msByProject = new Map();
  for (const m of ms) {
    if (!msByProject.has(m.project_id)) msByProject.set(m.project_id, []);
    msByProject.get(m.project_id).push(m);
  }

  const cards = [];
  for (const p of projects) {
    const list = msByProject.get(p.id) || [];
    if (!list.length) continue; // only projects that have stages/contracts in Master Plan
    const h = hours.get(p.id) || { h7: 0, h30: 0 };
    const score = s.weight7 * h.h7 + s.weight30 * (h.h30 / 4.3);

    // Relevant milestone per sub-contract: the first (by order) not fully submitted.
    const subs = new Map();
    for (const m of list) {
      if (!subs.has(m.subcontract)) subs.set(m.subcontract, []);
      subs.get(m.subcontract).push(m);
    }
    const relevant = [];
    for (const [sub, arr] of subs) {
      const m = arr.find((x) => (x.invoiced_pct || 0) < DONE);
      if (!m) continue;
      const d = dec.get(m.id) || null;
      const deferred = d && d.decision === 'defer' && d.defer_until && d.defer_until > today;
      const remainingAmount = (m.base_fee || 0) * (1 - (m.invoiced_pct || 0));
      relevant.push({
        ...m,
        subcontract: sub,
        status: submitStatus(m),
        remainingAmount,
        stagesInSub: arr.length,
        decision: d,
        deferred: !!deferred,
        // Hourly sub-contract: value of hours worked minus what was already invoiced.
        // rate = base fee / allocated hours. null when Master Plan has no per-stage hours.
        hourlyUnbilled: m.is_hourly && m.hours_alloc > 0 && m.hours_actual > 0
          ? (m.base_fee / m.hours_alloc) * m.hours_actual - (m.invoiced_pct || 0) * m.base_fee
          : null,
        hourlyMin: s.hourlyMinAmount,
      });
    }

    // New = started within the last `newMonths` months and nothing invoiced yet.
    const cutoff = new Date(today); cutoff.setMonth(cutoff.getMonth() - (s.newMonths || 3));
    const recent = !!p.start_date && p.start_date >= cutoff.toISOString().slice(0, 10);
    const isNew = recent && list.every((m) => (m.invoiced_pct || 0) === 0);
    const allDone = relevant.length === 0;
    const allDeferred = relevant.length > 0 && relevant.every((r) => r.deferred);
    const oi = openInv.get(p.id);
    let group;
    if (p.frozen || !p.active) group = 'frozen';
    else if (isNew) group = 'new';
    else group = 'active';

    cards.push({
      id: p.id, name: p.name, client: p.client, responsible: p.responsible,
      startDate: p.start_date, frozen: !!p.frozen, active: !!p.active,
      h7: h.h7, h30: h.h30, hTotal: h.h_total ?? null, score, group, isNew, allDone, allDeferred,
      relevant,
      openInvoices: oi ? { count: oi.n, amount: oi.amt - (oi.recv || 0) } : null,
      feeTotal: p.fee_total, leftToInvoice: p.left_to_invoice,
      ...lastInv(p.id),
    });
  }

  const rank = (c) => {
    if (c.group === 'new') return 0;
    if (c.group === 'frozen') return 3;
    return c.allDeferred || c.h30 === 0 ? 2 : 1;
  };
  cards.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return String(b.startDate || '').localeCompare(String(a.startDate || ''));
    return b.score - a.score;
  });
  return cards;
}

function projectDetail(id) {
  const p = db.prepare('SELECT * FROM projects WHERE id=?').get(id);
  if (!p) return null;
  const ms = db.prepare('SELECT * FROM milestones WHERE project_id=? AND present=1 ORDER BY subcontract, seq').all(id);
  const h = db.prepare('SELECT * FROM hours WHERE project_id=?').get(id) || { h7: 0, h30: 0 };
  const invoices = db.prepare('SELECT * FROM invoices WHERE project_id=? ORDER BY submitted_at DESC').all(id);
  const history = db.prepare(`SELECT * FROM decisions WHERE milestone_id IN (SELECT id FROM milestones WHERE project_id=?) ORDER BY id DESC`).all(id);
  const latest = latestDecisions();
  const firstOpen = new Map();
  for (const m of ms) if ((m.invoiced_pct || 0) < DONE && !firstOpen.has(m.subcontract)) firstOpen.set(m.subcontract, m.id);
  return {
    project: p, hours: h, invoices, history, ...lastInvoiceInfo()(id),
    milestones: ms.map((m) => ({
      ...m, status: submitStatus(m), decision: latest.get(m.id) || null,
      relevant: firstOpen.get(m.subcontract) === m.id,
      remainingAmount: (m.base_fee || 0) * (1 - (m.invoiced_pct || 0)),
    })),
  };
}

module.exports = { buildBoard, projectDetail };
