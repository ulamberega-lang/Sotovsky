// In-browser stand-in for the server, used only by the preview build (VITE_DEMO=1).
// Decisions are kept in memory for this visit only.
import data from './demo-data.json'

const decisions = new Map() // milestoneId -> latest decision
const history = []
const today = () => new Date().toISOString().slice(0, 10)
const me = { username: 'demo', displayName: 'תצוגה', role: 'admin' }

function withDecision(m) {
  const d = decisions.get(m.id) || m.decision || null
  return { ...m, decision: d, deferred: !!(d && d.decision === 'defer' && d.defer_until > today()) }
}

export async function demoApi(path, opts = {}) {
  const body = opts.body ? JSON.parse(opts.body) : {}
  if (path === '/me' || path === '/login') return me
  if (path === '/logout') return { ok: true }
  if (path === '/board') {
    const cards = data.cards.map((c) => {
      const relevant = c.relevant.map(withDecision)
      return { ...c, relevant, allDeferred: relevant.length > 0 && relevant.every((r) => r.deferred) }
    })
    return { cards, settings: data.settings, lastImports: [{ at: '2026-12-03 10:53:00', kind: 'stages', warnings: '[]' }] }
  }
  const pm = path.match(/^\/projects\/(.+)$/)
  if (pm) {
    const d = data.projects[decodeURIComponent(pm[1])]
    if (!d) throw new Error('פרויקט לא נמצא')
    return { ...d, milestones: d.milestones.map(withDecision), history: history.filter((h) => h.project_id === d.project.id) }
  }
  const md = path.match(/^\/milestones\/(.+)\/decision$/)
  if (md) {
    const id = decodeURIComponent(md[1])
    const d = { milestone_id: id, decision: body.decision, pct: body.decision === 'submit' ? Number(body.pct) : null,
      defer_until: body.decision === 'defer' ? body.deferUntil : null, note: body.note || null,
      user_name: me.displayName, created_at: new Date().toISOString().replace('T', ' ').slice(0, 19), id: history.length + 1 }
    if (body.decision === 'defer' && !d.defer_until) throw new Error('חסר תאריך דחייה')
    decisions.set(id, d)
    history.unshift({ ...d, project_id: id.split('|')[0] })
    return { ok: true }
  }
  if (path === '/users') return [{ username: 'demo', display_name: 'תצוגה', role: 'admin' }]
  throw new Error('בגרסת התצוגה אין העלאת קבצים או שינוי הגדרות')
}
