import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  AppBar, Toolbar, Typography, Box, Container, Card, CardContent, Chip, Stack, TextField, Button,
  InputAdornment, FormControlLabel, Switch, Alert, Dialog, DialogTitle, DialogContent, DialogActions,
  ToggleButtonGroup, ToggleButton, Table, TableHead, TableRow, TableCell, TableBody, Link, IconButton,
  MenuItem, Divider, CircularProgress, Tooltip, Paper,
} from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import SettingsIcon from '@mui/icons-material/Settings'
import LogoutIcon from '@mui/icons-material/Logout'
import EditNoteIcon from '@mui/icons-material/EditNote'
import CloseIcon from '@mui/icons-material/Close'
import { demoApi } from 'demo-api'

// ---------- helpers ----------
async function api(path, opts = {}) {
  if (demoApi) return demoApi(path, opts)
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
    ...opts,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'שגיאה'), { status: res.status })
  return data
}
const ils = (n) => (n == null ? '—' : `${Math.round(n).toLocaleString('he-IL')} ₪`)
const pct = (n) => (n == null ? '—' : `${Math.round(n * 100)}%`)
const hrs = (n) => (n ? n.toFixed(1) : '0')
const fmtDate = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '')
// "Since last invoice": hours reported after the last submitted invoice. When the invoice is
// older than the hours file (or there is none), the count starts at the file's first date.
const sinceText = (x, start) => {
  if (x.hoursSinceInvoice == null || !x.lastInvoiceDate) return null
  const partial = x.hoursSinceFrom && !(start && start >= x.hoursSinceFrom)
  return `${hrs(x.hoursSinceInvoice)}${partial ? ` (מאז ${fmtDate(x.hoursSinceFrom)})` : ''}`
}
const today = () => new Date().toISOString().slice(0, 10)

function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash)
  useEffect(() => {
    const f = () => setHash(window.location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return hash.replace(/^#\/?/, '')
}

const STATUS = {
  none: { label: 'לא הוגש', color: 'default' },
  partial: { label: 'הוגש חלקית', color: 'info' },
  submitted: { label: 'הוגש', color: 'primary' },
}
const DECISION = { submit: 'להגיש', hold: 'לא להגיש', defer: 'לדחות' }
const GROUP = { new: 'פרויקטים חדשים', active: 'פרויקטים פעילים', frozen: 'מוקפאים ולא פעילים' }

// ---------- login ----------
function Login({ onLogin }) {
  const [u, setU] = useState(''), [p, setP] = useState(''), [err, setErr] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    try { onLogin(await api('/login', { method: 'POST', body: { username: u, password: p } })) }
    catch (ex) { setErr(ex.message) }
  }
  return (
    <Container maxWidth="xs" sx={{ mt: 12 }}>
      <Paper sx={{ p: 4 }} component="form" onSubmit={submit}>
        <Typography variant="h5" fontWeight={700} mb={3}>מעקב אבני דרך והגשות</Typography>
        <Stack spacing={2}>
          <TextField label="שם משתמש" value={u} onChange={(e) => setU(e.target.value)} autoFocus />
          <TextField label="סיסמה" type="password" value={p} onChange={(e) => setP(e.target.value)} />
          {err && <Alert severity="error">{err}</Alert>}
          <Button type="submit" variant="contained" size="large">כניסה</Button>
        </Stack>
      </Paper>
    </Container>
  )
}

// ---------- decision dialog ----------
function DecisionDialog({ milestone, onClose, onSaved }) {
  const last = milestone?.decision
  const [decision, setDecision] = useState(last?.decision || 'submit')
  const [p, setP] = useState(last?.pct ?? 100)
  const [until, setUntil] = useState(last?.defer_until || '')
  const [note, setNote] = useState(last?.note || '')
  const [err, setErr] = useState('')
  if (!milestone) return null
  const save = async () => {
    try {
      await api(`/milestones/${encodeURIComponent(milestone.id)}/decision`, {
        method: 'POST', body: { decision, pct: p, deferUntil: until, note },
      })
      onSaved()
    } catch (ex) { setErr(ex.message) }
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>החלטה: {milestone.name}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" mb={2}>{milestone.subcontract}</Typography>
        <ToggleButtonGroup exclusive fullWidth value={decision} onChange={(e, v) => v && setDecision(v)} sx={{ mb: 2 }}>
          <ToggleButton value="submit">להגיש</ToggleButton>
          <ToggleButton value="hold">לא להגיש</ToggleButton>
          <ToggleButton value="defer">לדחות</ToggleButton>
        </ToggleButtonGroup>
        <Stack spacing={2}>
          {decision === 'submit' && (
            <TextField label="אחוז להגשה" type="number" value={p} onChange={(e) => setP(e.target.value)}
              inputProps={{ min: 0, max: 100 }} InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }} />
          )}
          {decision === 'defer' && (
            <TextField label="לדחות עד" type="date" value={until} onChange={(e) => setUntil(e.target.value)}
              InputLabelProps={{ shrink: true }} inputProps={{ min: today() }} />
          )}
          <TextField label="הערה" multiline minRows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          {err && <Alert severity="error">{err}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>ביטול</Button>
        <Button variant="contained" onClick={save}>שמירה</Button>
      </DialogActions>
    </Dialog>
  )
}

// ---------- milestone line (on a card) ----------
function MilestoneLine({ m, canEdit, onDecide }) {
  const d = m.decision
  const st = STATUS[m.status]
  return (
    <Box sx={{ py: 1, borderTop: '1px solid', borderColor: 'divider' }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="caption" color="text.secondary" sx={{ minWidth: 120 }}>{m.subcontract}</Typography>
        <Typography fontWeight={600}>{m.is_hourly ? 'חשבון שעות' : m.name}</Typography>
        {!m.is_hourly && <Chip size="small" label={`${pct(m.stage_pct)} · ${ils(m.base_fee)}`} variant="outlined" />}
        {m.is_hourly ? (
          m.hourlyUnbilled == null
            ? <Chip size="small" label="אין נתון שעות לשלב" />
            : m.hourlyUnbilled >= m.hourlyMin
              ? <Chip size="small" color="success" label={`אפשר להגיש · ${ils(m.hourlyUnbilled)}`} />
              : <Chip size="small" label={`הצטבר ${ils(m.hourlyUnbilled)} (מינ' ${ils(m.hourlyMin)})`} />
        ) : (
          <Chip size="small" color={st.color} label={m.status === 'partial' ? `${st.label} ${pct(m.invoiced_pct)}` : st.label} />
        )}
        {m.deferred && <Chip size="small" color="warning" label={`נדחה עד ${fmtDate(d.defer_until)}`} />}
        {d && !m.deferred && (
          <Chip size="small" color={d.decision === 'submit' ? 'success' : 'default'}
            label={`ניב: ${DECISION[d.decision]}${d.decision === 'submit' && d.pct != null ? ` ${d.pct}%` : ''}`} />
        )}
        <Box flexGrow={1} />
        {canEdit && (
          <Tooltip title="החלטה">
            <IconButton size="small" onClick={() => onDecide(m)}><EditNoteIcon /></IconButton>
          </Tooltip>
        )}
      </Stack>
      {(d?.note || m.mp_note) && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, pr: 1 }}>
          {d?.note ? `הערת ניב: ${d.note}` : `הערה קודמת: ${m.mp_note}`}
        </Typography>
      )}
    </Box>
  )
}

// ---------- main board ----------
function Board({ me }) {
  const [data, setData] = useState(null)
  const [q, setQ] = useState('')
  const [showFrozen, setShowFrozen] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [editing, setEditing] = useState(null)
  const load = useCallback(() => api('/board').then(setData), [])
  // A decision made in a project window shows on the list when the window closes.
  useEffect(() => {
    const f = () => { if (!window.location.hash.replace(/^#\/?/, '')) load() }
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [load])
  useEffect(() => { load() }, [load])
  const canEdit = me.role !== 'viewer'

  const cards = useMemo(() => {
    if (!data) return []
    const s = q.trim()
    return data.cards.filter((c) => {
      if (!showAll && c.allDone) return false
      if (!showFrozen && !showAll && c.group === 'frozen') return false
      if (s && !`${c.name} ${c.client || ''} ${c.id}`.includes(s)) return false
      return true
    })
  }, [data, q, showFrozen, showAll])

  if (!data) return <Box textAlign="center" mt={8}><CircularProgress /></Box>
  const lastImport = data.lastImports[0]
  let lastGroup = null

  return (
    <Container maxWidth="lg" sx={{ py: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} mb={2}>
        <TextField size="small" placeholder="חיפוש לפי שם, לקוח או מספר" value={q} onChange={(e) => setQ(e.target.value)}
          sx={{ minWidth: 300, bgcolor: 'white' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }} />
        <FormControlLabel control={<Switch checked={showFrozen} onChange={(e) => setShowFrozen(e.target.checked)} />} label="הצג מוקפאים" />
        <FormControlLabel control={<Switch checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />} label="הצג הכל" />
        <Box flexGrow={1} />
        <Typography variant="body2" color="text.secondary">
          {lastImport ? `עדכון אחרון: ${new Date(lastImport.at + 'Z').toLocaleString('he-IL')}` : 'עוד לא נטענו נתונים'}
          {' · '}{cards.length} פרויקטים
        </Typography>
      </Stack>
      {data.lastImports.slice(0, 6).some((l) => JSON.parse(l.warnings || '[]').length) && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {data.lastImports.slice(0, 6).flatMap((l) => JSON.parse(l.warnings || '[]')).slice(0, 4).join(' · ')}
        </Alert>
      )}
      <Stack spacing={1.5}>
        {cards.map((c) => {
          const header = c.group !== lastGroup ? (lastGroup = c.group, GROUP[c.group]) : null
          return (
            <Box key={c.id}>
              {header && <Typography variant="h6" fontWeight={700} mt={2} mb={1}>{header}</Typography>}
              <Card variant="outlined">
                <CardContent sx={{ pb: '12px !important' }}>
                  <Stack direction="row" alignItems="baseline" spacing={1.5} flexWrap="wrap" useFlexGap>
                    <Link href={`#project-${encodeURIComponent(c.id)}`} underline="hover" variant="h6" fontWeight={700} color="inherit">
                      {c.name}
                    </Link>
                    <Typography variant="body2" color="text.secondary">{c.id} · {c.client}</Typography>
                    {c.group === 'new' && <Chip size="small" color="secondary" label="חדש" />}
                    {c.group === 'frozen' && <Chip size="small" label="מוקפא" />}
                    {c.openInvoices && <Chip size="small" variant="outlined" color="warning" label={`${c.openInvoices.count} חשבונות פתוחים · ${ils(c.openInvoices.amount)}`} />}
                    <Box flexGrow={1} />
                    <Typography variant="caption" color="text.secondary">
                      שעות 7 ימים: <b>{hrs(c.h7)}</b> · 30 יום: <b>{hrs(c.h30)}</b>
                    </Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary" component="div" mt={0.5}>
                    התחלה: <b>{fmtDate(c.startDate) || '—'}</b>
                    {' · '}חשבון אחרון: <b>{fmtDate(c.lastInvoiceDate) || 'אין'}</b>
                    {sinceText(c, c.startDate) && <>{' · '}שעות מאז החשבון: <b>{sinceText(c, c.startDate)}</b></>}
                    {c.hTotal != null && <>{' · '}סה"כ שעות: <b>{hrs(c.hTotal)}</b></>}
                    {c.feeTotal ? <>{' · '}שכ"ט: <b>{ils(c.feeTotal)}</b></> : null}
                  </Typography>
                  <Box mt={1}>
                    {c.relevant.length === 0
                      ? <Typography variant="body2" color="text.secondary">אין אבן דרך להגשה</Typography>
                      : c.relevant.map((m) => <MilestoneLine key={m.id} m={m} canEdit={canEdit} onDecide={setEditing} />)}
                  </Box>
                </CardContent>
              </Card>
            </Box>
          )
        })}
      </Stack>
      {editing && <DecisionDialog milestone={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </Container>
  )
}

// ---------- project page ----------
// Opens over the list as a window; closing goes back to the list where it was.
const closeProject = () => { window.location.hash = '' }
function ProjectDialog({ id, me }) {
  return (
    <Dialog open onClose={closeProject} fullWidth maxWidth="lg" scroll="paper">
      <IconButton onClick={closeProject} title="סגירה" sx={{ position: 'absolute', top: 8, left: 8 }}><CloseIcon /></IconButton>
      <ProjectBody key={id} id={id} me={me} />
    </Dialog>
  )
}
function ProjectBody({ id, me }) {
  const [d, setD] = useState(null), [err, setErr] = useState(''), [editing, setEditing] = useState(null)
  const load = useCallback(() => api(`/projects/${encodeURIComponent(id)}`).then(setD).catch((e) => setErr(e.message)), [id])
  useEffect(() => { load() }, [load])
  if (err) return <DialogContent><Alert severity="error">{err}</Alert></DialogContent>
  if (!d) return <DialogContent><Box textAlign="center" my={6}><CircularProgress /></Box></DialogContent>
  const p = d.project, canEdit = me.role !== 'viewer'
  const paidInv = d.invoices.filter((i) => i.received >= (i.amount || 0) - 1)
  return (
    <>
    <DialogTitle sx={{ pl: 7 }}>
      <Typography variant="h5" component="span" fontWeight={700}>{p.name}</Typography>
      <Typography color="text.secondary">
        {p.id} · {p.client} · אחראי: {p.responsible || '—'} {p.frozen ? '· מוקפא' : ''}
      </Typography>
    </DialogTitle>
    <DialogContent dividers>
      <Stack direction="row" spacing={2} mb={3} flexWrap="wrap" useFlexGap>
        {[['תאריך התחלה', fmtDate(p.start_date) || '—'], ['שכ"ט', ils(p.fee_total)],
          ['שעות מתחילת הפרויקט', d.hours.h_total != null ? hrs(d.hours.h_total) : '—'],
          ['חשבון אחרון', fmtDate(d.lastInvoiceDate) || 'אין'],
          ...(sinceText(d, p.start_date) ? [['שעות מאז החשבון', sinceText(d, p.start_date)]] : []),
          ['שעות 7 ימים', hrs(d.hours.h7)], ['שעות 30 יום', hrs(d.hours.h30)],
          ['יתרה להגשה', ils(p.left_to_invoice)], ['התקבל', ils(p.received_total)]].map(([k, v]) => (
          <Paper key={k} variant="outlined" sx={{ px: 2, py: 1 }}>
            <Typography variant="caption" color="text.secondary">{k}</Typography>
            <Typography fontWeight={700}>{v}</Typography>
          </Paper>
        ))}
      </Stack>
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>תת חוזה</TableCell><TableCell>#</TableCell><TableCell>אבן דרך</TableCell>
              <TableCell>אחוז / סכום</TableCell><TableCell>הגשה</TableCell><TableCell>החלטת ניב</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {d.milestones.map((m) => (
              <TableRow key={m.id} sx={m.relevant ? { bgcolor: '#fff8e1' } : undefined}>
                <TableCell>{m.subcontract}</TableCell>
                <TableCell>{m.seq}</TableCell>
                <TableCell sx={{ fontWeight: m.relevant ? 700 : 400 }}>{m.name}</TableCell>
                <TableCell>{pct(m.stage_pct)} · {ils(m.base_fee)}</TableCell>
                <TableCell>
                  <Chip size="small" color={STATUS[m.status].color}
                    label={m.status === 'partial' ? `${STATUS[m.status].label} ${pct(m.invoiced_pct)}` : STATUS[m.status].label} />
                </TableCell>
                <TableCell>
                  {m.decision ? `${DECISION[m.decision.decision]}${m.decision.pct != null ? ` ${m.decision.pct}%` : ''}${m.decision.defer_until ? ` עד ${fmtDate(m.decision.defer_until)}` : ''}${m.decision.note ? ` · ${m.decision.note}` : ''}` : (m.mp_note || '')}
                </TableCell>
                <TableCell>{canEdit && m.status !== 'submitted' && <IconButton size="small" onClick={() => setEditing({ ...m })}><EditNoteIcon /></IconButton>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
      <Typography variant="h6" fontWeight={700} mt={4} mb={1}>חשבונות ({d.invoices.length}, שולמו {paidInv.length})</Typography>
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow>
            <TableCell>מס' רץ</TableCell><TableCell>תאריך הגשה</TableCell><TableCell>חוזה</TableCell><TableCell>תיאור</TableCell>
            <TableCell>סכום</TableCell><TableCell>התקבל</TableCell><TableCell>סטטוס</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {d.invoices.map((i) => (
              <TableRow key={i.run_no}>
                <TableCell>{i.run_no}</TableCell><TableCell>{fmtDate(i.submitted_at)}</TableCell><TableCell>{i.contract}</TableCell>
                <TableCell>{i.description}</TableCell><TableCell>{ils(i.amount)}</TableCell><TableCell>{ils(i.received)}</TableCell>
                <TableCell><Chip size="small" color={i.received >= (i.amount || 0) - 1 ? 'success' : i.status === 'הוגש' ? 'primary' : 'default'}
                  label={i.received >= (i.amount || 0) - 1 && i.amount ? 'שולם' : i.status} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
      {d.history.length > 0 && <>
        <Typography variant="h6" fontWeight={700} mt={4} mb={1}>היסטוריית החלטות</Typography>
        <Stack spacing={0.5}>
          {d.history.map((h) => (
            <Typography key={h.id} variant="body2">
              {new Date(h.created_at + 'Z').toLocaleString('he-IL')} · {h.user_name} · {h.milestone_id.split('|').slice(1).join(' / ')} · {DECISION[h.decision]}
              {h.pct != null ? ` ${h.pct}%` : ''}{h.defer_until ? ` עד ${fmtDate(h.defer_until)}` : ''}{h.note ? ` · ${h.note}` : ''}
            </Typography>
          ))}
        </Stack>
      </>}
      {editing && <DecisionDialog milestone={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </DialogContent>
    </>
  )
}

// ---------- admin ----------
const IMPORT_SLOTS = [
  ['stages', 'דוח תקצוב שעות לשלבים בתתי חוזים - מקוצר', 'MP_stages'],
  ['projects', 'ניהול עסקי > פרויקטים עסקיים', 'MP_projects'],
  ['pmProjects', 'ניהול פרויקט > פרויקטים (סטטוס מוקפא)', 'MP_pm_projects'],
  ['hoursTotal', 'דוח שעות עבודה > סיכום שעות לפרויקט, פעיל=הכל, מ-01/01/2000 עד היום', 'MP_hours_total'],
  ['hoursDetail', 'דוח שעות עבודה > סיכום שעות לפרויקט מפורט לעובדים (מ-01/01/2025 עד היום)', 'MP_hours_detail'],
  ['invoices', 'ניהול עסקי > חשבונות (בלי סינון)', 'MP_invoices'],
]
function Admin() {
  const [files, setFiles] = useState({}), [results, setResults] = useState(null), [busy, setBusy] = useState(false)
  const [settings, setSettings] = useState(null), [users, setUsers] = useState([]), [msg, setMsg] = useState('')
  const [nu, setNu] = useState({ username: '', displayName: '', password: '', role: 'viewer' })
  useEffect(() => { api('/board').then((d) => setSettings(d.settings)); api('/users').then(setUsers) }, [])

  const autoPick = (list) => {
    const next = { ...files }
    for (const f of list) {
      // "MP_stages.xls", "MP_stages (2).xls", "MP_stages_14-12.xls" all match MP_stages.
      const base = f.name.replace(/\.[^.]+$/, '').toLowerCase()
      const slot = IMPORT_SLOTS.find(([, , prefix]) => {
        const p = prefix.toLowerCase()
        return base === p || base.startsWith(p + ' ') || base.startsWith(p + '_') || base.startsWith(p + '(')
      })
      if (slot) next[slot[0]] = f
    }
    setFiles(next)
  }
  const doImport = async () => {
    const fd = new FormData()
    for (const [k, f] of Object.entries(files)) fd.append(k, f)
    setBusy(true)
    try { setResults((await api('/import', { method: 'POST', body: fd })).results); setFiles({}) }
    catch (e) { setResults([{ ok: false, label: 'ייבוא', error: e.message }]) }
    setBusy(false)
  }
  const saveSettings = async () => { setSettings(await api('/settings', { method: 'PUT', body: settings })); setMsg('ההגדרות נשמרו') }
  const addUser = async () => {
    try { await api('/users', { method: 'POST', body: nu }); setUsers(await api('/users')); setNu({ username: '', displayName: '', password: '', role: 'viewer' }); setMsg('המשתמש נשמר') }
    catch (e) { setMsg(e.message) }
  }

  return (
    <Container maxWidth="md" sx={{ py: 3 }}>
      <Button startIcon={<ArrowForwardIcon />} href="#">חזרה לרשימה</Button>
      <Typography variant="h5" fontWeight={700} my={2}>עדכון נתונים ממאסטר פלאן</Typography>
      <Paper sx={{ p: 3 }}>
        <Typography variant="body2" color="text.secondary" mb={2}>
          אפשר לבחור את כל הקבצים יחד. קבצים ששמם מתחיל ב-MP_stages, MP_projects וכו' משויכים אוטומטית. לא חייבים להעלות את כולם בכל פעם.
        </Typography>
        <Button variant="outlined" component="label">בחירת קבצים
          <input hidden multiple type="file" accept=".xls,.xlsx" onChange={(e) => autoPick([...e.target.files])} />
        </Button>
        <Stack spacing={1} mt={2}>
          {IMPORT_SLOTS.map(([k, label]) => (
            <Stack key={k} direction="row" spacing={1} alignItems="center">
              <Typography sx={{ minWidth: 320 }} variant="body2">{label}</Typography>
              <Button size="small" component="label">{files[k] ? files[k].name : 'בחירה'}
                <input hidden type="file" accept=".xls,.xlsx" onChange={(e) => setFiles({ ...files, [k]: e.target.files[0] })} />
              </Button>
            </Stack>
          ))}
        </Stack>
        <Button variant="contained" sx={{ mt: 2 }} disabled={busy || !Object.keys(files).length} onClick={doImport}>
          {busy ? 'מעדכן…' : 'עדכון נתונים'}
        </Button>
        {results && <Stack spacing={1} mt={2}>
          {results.map((r) => (
            <Alert key={r.label} severity={r.ok ? (r.warnings?.length ? 'warning' : 'success') : 'error'}>
              {r.label}: {r.ok ? `${r.rows} שורות` : r.error}{r.warnings?.length ? ` · ${r.warnings.slice(0, 3).join(' · ')}` : ''}
            </Alert>
          ))}
        </Stack>}
      </Paper>

      <Typography variant="h5" fontWeight={700} my={2}>הגדרות</Typography>
      {settings && <Paper sx={{ p: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label="מינימום לחשבון שעות (₪)" type="number" value={settings.hourlyMinAmount} onChange={(e) => setSettings({ ...settings, hourlyMinAmount: e.target.value })} />
          <TextField label="פרויקט חדש: התחיל ב-X חודשים אחרונים" type="number" value={settings.newMonths} onChange={(e) => setSettings({ ...settings, newMonths: e.target.value })} />
          <TextField label="משקל שעות 7 ימים" type="number" value={settings.weight7} onChange={(e) => setSettings({ ...settings, weight7: e.target.value })} inputProps={{ step: 0.1 }} />
          <TextField label="משקל שעות 30 יום" type="number" value={settings.weight30} onChange={(e) => setSettings({ ...settings, weight30: e.target.value })} inputProps={{ step: 0.1 }} />
        </Stack>
        <Button variant="contained" sx={{ mt: 2 }} onClick={saveSettings}>שמירת הגדרות</Button>
      </Paper>}

      <Typography variant="h5" fontWeight={700} my={2}>משתמשים</Typography>
      <Paper sx={{ p: 3 }}>
        {users.map((u) => (
          <Stack key={u.username} direction="row" spacing={2} alignItems="center" py={0.5}>
            <Typography sx={{ minWidth: 160 }}>{u.display_name}</Typography>
            <Typography color="text.secondary" sx={{ minWidth: 120 }}>{u.username}</Typography>
            <Chip size="small" label={{ admin: 'מנהל', editor: 'עורך', viewer: 'צופה' }[u.role]} />
          </Stack>
        ))}
        <Divider sx={{ my: 2 }} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField size="small" label="שם משתמש" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} />
          <TextField size="small" label="שם תצוגה" value={nu.displayName} onChange={(e) => setNu({ ...nu, displayName: e.target.value })} />
          <TextField size="small" label="סיסמה" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
          <TextField size="small" select label="תפקיד" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })} sx={{ minWidth: 110 }}>
            <MenuItem value="editor">עורך (ניב)</MenuItem><MenuItem value="viewer">צופה</MenuItem><MenuItem value="admin">מנהל</MenuItem>
          </TextField>
          <Button variant="outlined" onClick={addUser}>הוספה / עדכון</Button>
        </Stack>
      </Paper>
      {msg && <Alert sx={{ mt: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}
    </Container>
  )
}

// ---------- shell ----------
export default function App() {
  const [me, setMe] = useState(undefined)
  const route = useHashRoute()
  useEffect(() => { api('/me').then(setMe).catch(() => setMe(null)) }, [])
  if (me === undefined) return null
  if (!me) return <Login onLogin={setMe} />
  const logout = async () => { await api('/logout', { method: 'POST' }); setMe(null) }
  const projectId = route.startsWith('project-') ? decodeURIComponent(route.slice(8)) : null
  return (
    <>
      <AppBar position="sticky" elevation={0}>
        <Toolbar>
          <Link href="#" color="inherit" underline="none"><Typography variant="h6" fontWeight={700}>מעקב אבני דרך והגשות</Typography></Link>
          <Box flexGrow={1} />
          <Typography variant="body2" sx={{ mx: 2 }}>{me.displayName}</Typography>
          {me.role === 'admin' && <IconButton color="inherit" href="#admin" title="עדכון נתונים והגדרות"><SettingsIcon /></IconButton>}
          <IconButton color="inherit" onClick={logout} title="יציאה"><LogoutIcon /></IconButton>
        </Toolbar>
      </AppBar>
      {import.meta.env.VITE_DEMO && (
        <Alert severity="info" sx={{ borderRadius: 0 }}>
          גרסת תצוגה: שלבים מהדוח של 03/12, שעות וחשבונות מהייצוא של 14/12. אפשר לנסות החלטות, אבל הן לא נשמרות.
        </Alert>
      )}
      {route === 'admin' && me.role === 'admin' ? <Admin /> : <Board me={me} />}
      {projectId && <ProjectDialog id={projectId} me={me} />}
    </>
  )
}
