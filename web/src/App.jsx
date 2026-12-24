import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  AppBar, Toolbar, Typography, Box, Container, Card, CardContent, Chip, Stack, TextField, Button,
  InputAdornment, FormControlLabel, Switch, Alert, Dialog, DialogTitle, DialogContent, DialogActions,
  ToggleButtonGroup, ToggleButton, Table, TableHead, TableRow, TableCell, TableBody, Link, IconButton,
  MenuItem, Divider, CircularProgress, Tooltip, Paper, Badge,
} from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import SettingsIcon from '@mui/icons-material/Settings'
import LogoutIcon from '@mui/icons-material/Logout'
import EditNoteIcon from '@mui/icons-material/EditNote'
import NoteAddIcon from '@mui/icons-material/NoteAddOutlined'
import CloseIcon from '@mui/icons-material/Close'
import ListAltIcon from '@mui/icons-material/ListAlt'
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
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
// note / followup are what Niv enters now; submit / hold / defer are older entries, still shown as they were.
const DECISION = { submit: 'להגיש', hold: 'לא להגיש', defer: 'לדחות', note: 'הערה', followup: 'מעקב' }
const OLD_KINDS = ['submit', 'hold', 'defer']
const SORT_OPTIONS = [
  { value: 'h30', label: 'שעות בחודש האחרון' },
  { value: 'h90', label: 'שעות ב-3 חודשים' },
  { value: 'since', label: 'שעות מאז החשבון האחרון' },
]
const GROUP = { new: 'פרויקטים חדשים', active: 'פרויקטים פעילים', frozen: 'מוקפאים ולא פעילים' }

// ---------- login ----------
function Login({ onLogin }) {
  const [u, setU] = useState(''), [p, setP] = useState(''), [err, setErr] = useState('')
  const [setup, setSetup] = useState(null), [name, setName] = useState(''), [p2, setP2] = useState('')
  useEffect(() => { api('/setup').then(setSetup).catch(() => setSetup({ needed: false })) }, [])
  const submit = async (e) => {
    e.preventDefault()
    setErr('')
    try {
      if (setup?.needed) {
        if (p !== p2) return setErr('הסיסמאות לא זהות')
        onLogin(await api('/setup', { method: 'POST', body: { username: u, displayName: name, password: p } }))
      } else onLogin(await api('/login', { method: 'POST', body: { username: u, password: p } }))
    } catch (ex) { setErr(ex.message) }
  }
  const first = setup?.needed
  return (
    <Container maxWidth="xs" sx={{ mt: 12 }}>
      <Paper sx={{ p: 4 }} component="form" onSubmit={submit}>
        <Typography variant="h5" fontWeight={700} mb={first ? 1 : 3}>מעקב אבני דרך והגשות</Typography>
        {first && <Typography color="text.secondary" mb={3}>כניסה ראשונה: יוצרים את משתמש המנהל.</Typography>}
        {first && !setup.ready ? (
          <Alert severity="warning">לפני הכניסה הראשונה צריך להגדיר ב-Render את DATABASE_URL (כתובת מסד הנתונים מ-Neon).</Alert>
        ) : (
          <Stack spacing={2}>
            {first && <TextField label="שם לתצוגה" value={name} onChange={(e) => setName(e.target.value)} />}
            <TextField label="שם משתמש" value={u} onChange={(e) => setU(e.target.value)} autoFocus />
            <TextField label="סיסמה" type="password" value={p} onChange={(e) => setP(e.target.value)} />
            {first && <TextField label="סיסמה שוב" type="password" value={p2} onChange={(e) => setP2(e.target.value)} />}
            {err && <Alert severity="error">{err}</Alert>}
            <Button type="submit" variant="contained" size="large">{first ? 'יצירת מנהל וכניסה' : 'כניסה'}</Button>
          </Stack>
        )}
      </Paper>
    </Container>
  )
}

// ---------- decision dialog ----------
// A note from Niv on a milestone or on the whole project, with an optional follow-up date for the calendar.
function NoteDialog({ milestone, project, onClose, onSaved }) {
  const last = milestone?.decision
  const [note, setNote] = useState(milestone && last?.decision !== 'submit' && last?.decision !== 'hold' ? last?.note || '' : '')
  const [until, setUntil] = useState(milestone && last?.defer_until > today() ? last.defer_until : '')
  const [err, setErr] = useState('')
  if (!milestone && !project) return null
  const save = async () => {
    try {
      const url = milestone ? `/milestones/${encodeURIComponent(milestone.id)}/decision` : `/projects/${encodeURIComponent(project.id)}/note`
      await api(url, { method: 'POST', body: { note, followUp: until || null } })
      onSaved()
    } catch (ex) { setErr(ex.message) }
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{milestone ? `הערה לאבן דרך: ${milestone.is_hourly ? 'חשבון שעות' : milestone.name}` : `הערה לפרויקט: ${project.name}`}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{milestone ? milestone.subcontract : `פרויקט ${project.id}`}</Typography>
        <Stack spacing={2}>
          <TextField label="הערה" multiline minRows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
          <TextField label="תאריך מעקב (לא חובה)" type="date" value={until} onChange={(e) => setUntil(e.target.value)}
            helperText="אם תבחר תאריך, ההערה תופיע ביומן בתאריך הזה"
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: today() } }} />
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

// ---------- small display pieces ----------
// A label over a value; the row of these replaces "a · b · c" strings.
function Stat({ label, value, strong, compact }) {
  return (
    <Box sx={{ minWidth: compact ? 64 : 96, flexShrink: 0, whiteSpace: 'nowrap' }}>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ lineHeight: 1.3, fontSize: compact ? 11 : undefined }}>{label}</Typography>
      <Typography fontWeight={strong ? 700 : 600} color={strong ? 'secondary.main' : 'text.primary'} sx={{ fontSize: compact ? 13 : 15, lineHeight: 1.4 }}>{value}</Typography>
    </Box>
  )
}
function StatRow({ items, compact }) {
  return (
    <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", columnGap: compact ? 2.5 : 4, rowGap: compact ? 0.75 : 1.5 }}>
      {items.filter(Boolean).map(([label, value, strong]) => <Stat key={label} label={label} value={value} strong={strong} compact={compact} />)}
    </Stack>
  )
}
// How much of the fee has been invoiced: the one figure Niv scans for on every project.
function FeeGauge({ fee, left, compact }) {
  if (!fee || fee <= 0) return null
  const billed = Math.min(Math.max(fee - (left ?? fee), 0), fee)
  const share = billed / fee
  return (
    <Box sx={{ width: { xs: '100%', sm: compact ? 170 : 220 }, flexShrink: 0 }}>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ fontSize: compact ? 11 : undefined }}>
        חויב <Box component="b" sx={{ color: 'text.primary' }}>{Math.round(share * 100)}%</Box> מהשכ"ט
      </Typography>
      <Box role="meter" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100} aria-label='חויב מתוך שכ"ט'
        sx={{ height: compact ? 6 : 8, borderRadius: 4, bgcolor: '#DCE7EC', overflow: 'hidden', my: compact ? 0.25 : 0.5 }}>
        <Box sx={{ height: '100%', width: `${share * 100}%`, bgcolor: 'secondary.main', borderRadius: 4 }} />
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: compact ? 11 : undefined }}>{ils(billed)} מתוך {ils(fee)}</Typography>
    </Box>
  )
}

// ---------- milestone line (on a card) ----------
function MilestoneLine({ m, canEdit, onDecide }) {
  const d = m.decision
  const st = STATUS[m.status]
  return (
    <Box sx={{ py: 0.5, px: 1.5, fontSize: 14, '&:not(:first-of-type)': { borderTop: '1px solid', borderColor: 'divider' } }}>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: "wrap" }}>
        <Typography variant="body2" color="text.secondary" sx={{ minWidth: { sm: 150 }, flexBasis: { xs: '100%', sm: 'auto' }, flexShrink: 0 }}>{m.subcontract}</Typography>
        <Typography variant="body2" fontWeight={600}>{m.is_hourly ? 'חשבון שעות' : m.name}</Typography>
        {!m.is_hourly && <Typography variant="body2" color="text.secondary">{pct(m.stage_pct)} מהחוזה, {ils(m.base_fee)}</Typography>}
        {m.is_hourly ? (
          m.hourlyUnbilled == null
            ? <Chip size="small" label="אין נתון שעות לשלב" />
            : m.hourlyUnbilled >= m.hourlyMin
              ? <Chip size="small" color="success" label={`אפשר להגיש: ${ils(m.hourlyUnbilled)}`} />
              : <Chip size="small" label={`הצטבר ${ils(m.hourlyUnbilled)} (מינ' ${ils(m.hourlyMin)})`} />
        ) : (
          <Chip size="small" color={st.color} label={m.status === 'partial' ? `${st.label} ${pct(m.invoiced_pct)}` : st.label} />
        )}
        {m.deferred && <Chip size="small" color="warning" label={`${d.decision === 'defer' ? 'נדחה' : 'מעקב'} עד ${fmtDate(d.defer_until)}`} />}
        {d && !m.deferred && ['submit', 'hold', 'defer'].includes(d.decision) && (
          <Chip size="small" color={d.decision === 'submit' ? 'success' : 'default'}
            label={`ניב: ${DECISION[d.decision]}${d.decision === 'submit' && d.pct != null ? ` ${d.pct}%` : ''}`} />
        )}
        <Box flexGrow={1} />
        {canEdit && (
          <Tooltip title="הערה לאבן הדרך">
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
  const [editing, setEditing] = useState(null), [noting, setNoting] = useState(null)
  const [sort, setSort] = useState(() => localStorage.getItem('boardSort') || 'h30')
  const load = useCallback(() => api(`/board?sort=${sort}`).then(setData), [sort])
  const changeSort = (v) => { localStorage.setItem('boardSort', v); setSort(v) }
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
        <TextField select size="small" label="סדר לפי" value={sort} onChange={(e) => changeSort(e.target.value)} sx={{ minWidth: 220, bgcolor: 'white' }}>
          {SORT_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
        </TextField>
        <FormControlLabel control={<Switch checked={showFrozen} onChange={(e) => setShowFrozen(e.target.checked)} />} label="הצג מוקפאים" />
        <FormControlLabel control={<Switch checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />} label="הצג הכל" />
        <Box flexGrow={1} />
        <Typography variant="body2" color="text.secondary">
          {lastImport ? `עודכן ${new Date(lastImport.at + 'Z').toLocaleString('he-IL')}, ${cards.length} פרויקטים` : 'עוד לא נטענו נתונים'}
        </Typography>
      </Stack>
      {data.lastImports.slice(0, 6).some((l) => JSON.parse(l.warnings || '[]').length) && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {data.lastImports.slice(0, 6).flatMap((l) => JSON.parse(l.warnings || '[]')).slice(0, 4).join(' · ')}
        </Alert>
      )}
      <Stack spacing={1}>
        {cards.map((c) => {
          const header = c.group !== lastGroup ? (lastGroup = c.group, GROUP[c.group]) : null
          const count = header ? cards.filter((x) => x.group === c.group).length : 0
          const since = sinceText(c, c.startDate)
          return (
            <Box key={c.id}>
              {header && (
                <Stack direction="row" alignItems="baseline" spacing={1.5} sx={{ mt: 2.5, mb: 1 }}>
                  <Typography variant="h6" component="h2" fontWeight={700}>{header}</Typography>
                  <Typography color="text.secondary">{count}</Typography>
                </Stack>
              )}
              <Card sx={c.group === 'new' ? { borderLeft: '4px solid', borderLeftColor: 'secondary.main' } : undefined}>
                <Box sx={{ px: 1.5, py: 1 }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1, md: 2.5 }} alignItems={{ md: 'center' }}>
                    <Box sx={{ minWidth: 0, flex: { md: '1 1 260px' } }}>
                      <Stack direction="row" alignItems="center" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
                        <Link href={`#project-${encodeURIComponent(c.id)}`} underline="hover" color="inherit"
                          sx={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.3 }}>
                          {c.name}
                        </Link>
                        {c.group === 'new' && <Chip size="small" color="secondary" label="חדש" sx={{ height: 20 }} />}
                        {c.group === 'frozen' && <Chip size="small" label="מוקפא" sx={{ height: 20 }} />}
                        {c.openInvoices && <Chip size="small" variant="outlined" color="warning" sx={{ height: 20 }} label={`${c.openInvoices.count} חשבונות פתוחים, ${ils(c.openInvoices.amount)}`} />}
                        {canEdit && (
                          <Tooltip title="הערה לפרויקט">
                            <IconButton size="small" aria-label="הערה לפרויקט" onClick={() => setNoting(c)} sx={{ p: 0.25 }}><NoteAddIcon fontSize="small" /></IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" component="div">פרויקט {c.id}, {c.client}</Typography>
                    </Box>
                    <StatRow compact items={[
                      ['התחלה', fmtDate(c.startDate) || '—'],
                      ['חשבון אחרון', fmtDate(c.lastInvoiceDate) || 'אין'],
                      since && ['מאז החשבון', since, sort === 'since'],
                      ['7 ימים', hrs(c.h7)],
                      ['30 יום', hrs(c.h30), sort === 'h30'],
                      c.h90 != null && ['3 חודשים', hrs(c.h90), sort === 'h90'],
                      c.hTotal != null && ['סה"כ שעות', hrs(c.hTotal)],
                    ]} />
                    <FeeGauge compact fee={c.feeTotal} left={c.leftToInvoice} />
                  </Stack>
                </Box>
                {c.projectNote && (
                  <Typography variant="body2" sx={{ px: 1.5, pb: 0.75 }}>
                    <b>הערה לפרויקט:</b> {c.projectNote.note || ''}
                    {c.projectNote.defer_until && <Chip size="small" color="warning" sx={{ height: 20, mx: 1 }} label={`מעקב ${fmtDate(c.projectNote.defer_until)}`} />}
                    <Typography component="span" variant="caption" color="text.secondary"> ({c.projectNote.user_name}, {fmtDate(c.projectNote.created_at)})</Typography>
                  </Typography>
                )}
                <Box sx={{ bgcolor: '#F6F9FA', borderTop: '1px solid', borderColor: 'divider' }}>
                  {c.relevant.length === 0
                    ? <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 0.5 }}>אין אבן דרך להגשה</Typography>
                    : c.relevant.map((m) => <MilestoneLine key={m.id} m={m} canEdit={canEdit} onDecide={setEditing} />)}
                </Box>
              </Card>
            </Box>
          )
        })}
      </Stack>
      {editing && <NoteDialog milestone={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
      {noting && <NoteDialog project={noting} onClose={() => setNoting(null)} onSaved={() => { setNoting(null); load() }} />}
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
  const [d, setD] = useState(null), [err, setErr] = useState(''), [editing, setEditing] = useState(null), [noting, setNoting] = useState(false)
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
        פרויקט {p.id}, {p.client}{p.responsible ? `, באחריות ${p.responsible}` : ''}{p.frozen ? ', מוקפא' : ''}
      </Typography>
    </DialogTitle>
    <DialogContent dividers>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} justifyContent="space-between" mb={3}>
        <StatRow items={[
          ['תאריך התחלה', fmtDate(p.start_date) || '—'],
          ['שכ"ט', ils(p.fee_total)],
          ['יתרה להגשה', ils(p.left_to_invoice)],
          ['התקבל', ils(p.received_total)],
          ['חשבון אחרון', fmtDate(d.lastInvoiceDate) || 'אין'],
          sinceText(d, p.start_date) && ['שעות מאז החשבון', sinceText(d, p.start_date), true],
          ['7 ימים', hrs(d.hours.h7)],
          ['30 יום', hrs(d.hours.h30)],
          d.h90 != null && ['3 חודשים', hrs(d.h90)],
          ['מתחילת הפרויקט', d.hours.h_total != null ? hrs(d.hours.h_total) : '—'],
        ]} />
        <FeeGauge fee={p.fee_total} left={p.left_to_invoice} />
      </Stack>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="h6" fontWeight={700} sx={{ flexGrow: 1 }}>הערות לפרויקט</Typography>
        {canEdit && <Button startIcon={<EditNoteIcon />} onClick={() => setNoting(true)}>הוספת הערה</Button>}
      </Stack>
      {d.history.filter((h) => h.project_id && !h.status).length === 0
        ? <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>אין הערות פתוחות לפרויקט.</Typography>
        : <Stack spacing={0.75} sx={{ mb: 3 }}>
            {d.history.filter((h) => h.project_id && !h.status).map((h) => (
              <Paper key={h.id} variant="outlined" sx={{ p: 1.25 }}>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{h.note}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {h.user_name}, {fmtDate(h.created_at)}{h.defer_until ? `. מעקב ב-${fmtDate(h.defer_until)}` : ''}
                </Typography>
              </Paper>
            ))}
          </Stack>}
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>תת חוזה</TableCell><TableCell>#</TableCell><TableCell>אבן דרך</TableCell>
              <TableCell>אחוז / סכום</TableCell><TableCell>הגשה</TableCell><TableCell>הערת ניב</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {d.milestones.map((m) => (
              <TableRow key={m.id} sx={m.relevant ? { bgcolor: '#E8F2F4' } : undefined}>
                <TableCell>{m.subcontract}</TableCell>
                <TableCell>{m.seq}</TableCell>
                <TableCell sx={{ fontWeight: m.relevant ? 700 : 400 }}>{m.name}</TableCell>
                <TableCell>{pct(m.stage_pct)}, {ils(m.base_fee)}</TableCell>
                <TableCell>
                  <Chip size="small" color={STATUS[m.status].color}
                    label={m.status === 'partial' ? `${STATUS[m.status].label} ${pct(m.invoiced_pct)}` : STATUS[m.status].label} />
                </TableCell>
                <TableCell>
                  {m.decision ? decisionText(m.decision) + (m.decision.note && OLD_KINDS.includes(m.decision.decision) ? `: ${m.decision.note}` : '') : (m.mp_note || '')}
                </TableCell>
                <TableCell>{canEdit && m.status !== 'submitted' && <IconButton size="small" onClick={() => setEditing({ ...m })}><EditNoteIcon /></IconButton>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
      <Typography variant="h6" mt={4} mb={1}>חשבונות ({d.invoices.length}, שולמו {paidInv.length})</Typography>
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
        <Typography variant="h6" fontWeight={700} sx={{ mt: 4, mb: 1 }}>היסטוריית הערות</Typography>
        <Stack spacing={0.5}>
          {d.history.map((h) => (
            <Typography key={h.id} variant="body2">
              {new Date(h.created_at + 'Z').toLocaleString('he-IL')} · {h.user_name} · {h.milestone_id ? h.milestone_id.split('|').slice(1).join(' / ') : 'כל הפרויקט'} · {decisionText(h)}
              {h.note && OLD_KINDS.includes(h.decision) ? ` · ${h.note}` : ''}
            </Typography>
          ))}
        </Stack>
      </>}
      {editing && <NoteDialog milestone={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
      {noting && <NoteDialog project={{ id: p.id, name: p.name }} onClose={() => setNoting(false)} onSaved={() => { setNoting(false); load() }} />}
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
  const downloadScript = async () => {
    const r = await fetch('/api/upload-script', { method: 'POST', credentials: 'same-origin' })
    if (!r.ok) return setMsg('ההורדה נכשלה')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await r.blob())
    a.download = 'niv-upload.bat'
    a.click()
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

      <Paper sx={{ p: 3, mt: 2 }}>
        <Typography fontWeight={700} mb={1}>העלאה אוטומטית מהמחשב במשרד</Typography>
        <Typography variant="body2" color="text.secondary" mb={2}>
          מורידים קובץ ומפעילים אותו פעם אחת בלחיצה כפולה. מאז הוא מעלה כל יום בשעה 13:00 את קבצי MP_ מתיקיית המסמכים.
          הורדה חדשה מבטלת את הקובץ הקודם.
        </Typography>
        <Button variant="outlined" onClick={downloadScript}>הורדת קובץ העלאה אוטומטית</Button>
      </Paper>

      <Typography variant="h5" fontWeight={700} my={2}>הגדרות</Typography>
      {settings && <Paper sx={{ p: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label="מינימום לחשבון שעות (₪)" type="number" value={settings.hourlyMinAmount} onChange={(e) => setSettings({ ...settings, hourlyMinAmount: e.target.value })} />
          <TextField label="פרויקט חדש: התחיל ב-X חודשים אחרונים" type="number" value={settings.newMonths} onChange={(e) => setSettings({ ...settings, newMonths: e.target.value })} />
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

// ---------- Niv's decisions: log and calendar ----------
const decisionText = (r) => r.decision === 'submit' ? `להגיש ${r.pct ?? 100}%`
  : r.decision === 'defer' ? `לדחות עד ${fmtDate(r.defer_until)}`
  : r.decision === 'hold' ? 'לא להגיש'
  : r.decision === 'followup' ? `מעקב ${fmtDate(r.defer_until)}${r.note ? `: ${r.note}` : ''}`
  : r.note || 'הערה'
const DECISION_COLOR = { submit: 'success', hold: 'default', defer: 'warning', followup: 'warning', note: 'info' }
const chipText = (r) => (r.decision === 'followup' ? `מעקב ${fmtDate(r.defer_until)}` : r.decision === 'note' ? 'הערה' : decisionText(r))
const stageAmount = (r) => (r.is_hourly ? 'לפי שעות' : `${pct(r.stage_pct)} מהחוזה, ${ils(r.base_fee)}`)
const projectLabel = (r) => `${r.project_name || ''} (${r.project_id || '?'})`

function downloadCsv(rows) {
  const head = ['תאריך', 'מי', 'פרויקט', 'מספר', 'לקוח', 'תת חוזה', 'שלב', 'סכום השלב', 'סוג', 'הערה', 'אחרונה']
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = rows.map((r) => [fmtDate(r.created_at), r.user_name, r.project_name, r.project_id, r.client, r.subcontract,
    r.milestone_id ? r.stage : 'כל הפרויקט', !r.milestone_id ? '' : r.is_hourly ? 'לפי שעות' : Math.round(r.base_fee || 0), chipText(r), r.note, r.is_latest ? 'כן' : 'לא'].map(esc).join(','))
  const blob = new Blob(['\ufeff' + [head.map(esc).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `הערות-ניב-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
}

function DecisionRow({ r, isNew, me, onChange }) {
  const can = me && (me.role === 'admin' || me.role === 'editor')
  const setStatus = async (status) => { await api(`/decisions/${r.id}/status`, { method: 'POST', body: { status } }); onChange?.() }
  return (
    <Paper variant="outlined" sx={{ p: 2, opacity: r.status ? 0.6 : 1, borderInlineStart: isNew ? '4px solid' : undefined, borderInlineStartColor: 'secondary.main' }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
        <Chip size="small" color={DECISION_COLOR[r.decision] || 'default'} label={chipText(r)} />
        {!r.milestone_id && <Chip size="small" variant="outlined" label="הערה לפרויקט" />}
        {r.status === 'done' && <Chip size="small" color="success" variant="outlined" label={`בוצע (${r.status_by}, ${fmtDate(r.status_at)})`} />}
        {r.status === 'deleted' && <Chip size="small" variant="outlined" label={`נמחק (${r.status_by})`} />}
        {isNew && !r.status && <Chip size="small" color="secondary" variant="outlined" label="חדש" />}
        {!r.is_latest && <Chip size="small" variant="outlined" label="יש הערה מאוחרת יותר" />}
        <Box sx={{ flexGrow: 1 }} />
        <Typography variant="caption" color="text.secondary">{fmtDate(r.created_at)}, {r.user_name}</Typography>
      </Stack>
      <Link href={`#project-${encodeURIComponent(r.project_id)}`} underline="hover" color="inherit">
        <Typography fontWeight={700} sx={{ mt: 1 }}>{projectLabel(r)}</Typography>
      </Link>
      <Typography variant="body2" color="text.secondary">
        {r.milestone_id ? `${[r.client, r.subcontract, r.stage].filter(Boolean).join(', ')}. ${stageAmount(r)}` : [r.client, 'כל הפרויקט'].filter(Boolean).join(', ')}
      </Typography>
      {r.note && <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>הערה: {r.note}</Typography>}
      {can && onChange && (
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
          {r.status
            ? <Button size="small" onClick={() => setStatus(null)}>החזרה לרשימה</Button>
            : <>
                <Button size="small" variant="outlined" color="success" onClick={() => setStatus('done')}>בוצע</Button>
                <Button size="small" color="inherit" onClick={() => setStatus('deleted')}>מחיקה</Button>
              </>}
        </Stack>
      )}
    </Paper>
  )
}

function DecisionsPage({ me }) {
  const [data, setData] = useState(null), [filter, setFilter] = useState('all'), [q, setQ] = useState('')
  const [show, setShow] = useState('open')
  const reload = () => api('/decisions').then(setData)
  useEffect(() => {
    api('/decisions').then((d) => { setData(d); api('/decisions/seen', { method: 'POST' }) })
  }, [])
  if (!data) return <Box sx={{ textAlign: 'center', mt: 6 }}><CircularProgress /></Box>
  const rows = data.rows.filter((r) => (show === 'open' ? !r.status : r.status === show)
    && (filter === 'all' || (filter === 'project' ? !r.milestone_id : filter === 'followup' ? !!r.defer_until : !!r.milestone_id))
    && (!q || `${r.project_name} ${r.project_id} ${r.client} ${r.note}`.includes(q)))
  const newCount = data.rows.filter((r) => r.id > data.seen).length
  return (
    <Container maxWidth="md" sx={{ py: 3 }}>
      <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
        <Typography variant="h5" fontWeight={700}>החלטות והערות</Typography>
        {newCount > 0 && <Chip color="secondary" label={`${newCount} חדשות מאז הביקור הקודם`} />}
        <Box  sx={{ flexGrow: 1 }} />
        <Button variant="outlined" onClick={() => downloadCsv(rows)}>הורדה ל-Excel</Button>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <ToggleButtonGroup size="small" exclusive value={filter} onChange={(e, v) => v && setFilter(v)}>
          <ToggleButton value="all">הכל</ToggleButton>
          <ToggleButton value="milestone">אבני דרך</ToggleButton>
          <ToggleButton value="project">פרויקטים</ToggleButton>
          <ToggleButton value="followup">עם תאריך מעקב</ToggleButton>
        </ToggleButtonGroup>
        <ToggleButtonGroup size="small" exclusive value={show} onChange={(e, v) => v && setShow(v)}>
          <ToggleButton value="open">פתוחים</ToggleButton>
          <ToggleButton value="done">בוצעו</ToggleButton>
          <ToggleButton value="deleted">נמחקו</ToggleButton>
        </ToggleButtonGroup>
        <TextField size="small" placeholder="חיפוש פרויקט, לקוח או הערה" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flexGrow: 1 }} />
      </Stack>
      {!rows.length && <Alert severity="info">{show === 'open' ? 'אין פריטים פתוחים. כשניב יכתוב הערה, היא תופיע כאן.' : 'אין פריטים כאן.'}</Alert>}
      <Stack spacing={1.5}>{rows.map((r) => <DecisionRow key={r.id} r={r} isNew={r.id > data.seen} me={me} onChange={reload} />)}</Stack>
    </Container>
  )
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
function CalendarPage({ me }) {
  const [rows, setRows] = useState(null)
  const reload = () => api('/calendar').then((d) => setRows(d.rows))
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [day, setDay] = useState(() => iso(new Date()))
  useEffect(() => { api('/calendar').then((d) => setRows(d.rows)) }, [])
  if (!rows) return <Box sx={{ textAlign: 'center', mt: 6 }}><CircularProgress /></Box>
  const byDay = {}
  for (const r of rows) (byDay[r.defer_until] ||= []).push(r)
  const today = iso(new Date())
  const start = new Date(month); start.setDate(1 - start.getDay()) // weeks start on Sunday
  const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d })
  const shift = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))
  const overdue = rows.filter((r) => r.defer_until < today)
  const list = byDay[day] || []
  return (
    <Container maxWidth="md" sx={{ py: 3 }}>
      <Typography variant="h5" fontWeight={700} sx={{ mb: 2 }}>יומן מעקב</Typography>
      {overdue.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {overdue.length} פריטים שתאריך המעקב שלהם כבר עבר ועדיין לא סומנו כבוצע.{' '}
          <Link component="button" onClick={() => setDay('overdue')}>הצגה</Link>
        </Alert>
      )}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
          <IconButton onClick={() => shift(-1)} title="חודש קודם"><ChevronRightIcon /></IconButton>
          <Typography fontWeight={700} sx={{ flexGrow: 1, textAlign: 'center' }}>{MONTHS[month.getMonth()]} {month.getFullYear()}</Typography>
          <IconButton onClick={() => shift(1)} title="חודש הבא"><ChevronLeftIcon /></IconButton>
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
          {['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'].map((w) => <Typography key={w} variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>{w}</Typography>)}
          {cells.map((d) => {
            const k = iso(d), n = byDay[k]?.length || 0, inMonth = d.getMonth() === month.getMonth()
            return (
              <Button key={k} onClick={() => setDay(k)} variant={k === day ? 'contained' : 'text'} color={n ? 'secondary' : 'inherit'}
                sx={{ minWidth: 0, height: 56, flexDirection: 'column', opacity: inMonth ? 1 : 0.4,
                  outline: k === today ? '1px solid' : 'none', outlineColor: 'divider', bgcolor: n && k !== day ? 'rgba(28,114,135,0.08)' : undefined }}>
                <span>{d.getDate()}</span>
                {n > 0 && <Typography variant="caption" fontWeight={700}>{n}</Typography>}
              </Button>
            )
          })}
        </Box>
      </Paper>
      <Typography variant="h6" fontWeight={700} sx={{ mt: 3, mb: 1 }}>
        {day === 'overdue' ? 'תאריך המעקב עבר' : `מעקב לתאריך ${fmtDate(day)}`}
      </Typography>
      {!(day === 'overdue' ? overdue : list).length && <Typography color="text.secondary">אין פריטים לתאריך הזה.</Typography>}
      <Stack spacing={1.5}>{(day === 'overdue' ? overdue : list).map((r) => <DecisionRow key={r.id} r={r} me={me} onChange={reload} />)}</Stack>
    </Container>
  )
}

// ---------- shell ----------
export default function App() {
  const [me, setMe] = useState(undefined)
  const route = useHashRoute()
  const [unseen, setUnseen] = useState(0)
  useEffect(() => { api('/me').then(setMe).catch(() => setMe(null)) }, [])
  useEffect(() => { if (me) api('/decisions/unseen').then((d) => setUnseen(d.count)).catch(() => {}) }, [me, route])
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
          <IconButton color="inherit" href="#decisions" title="החלטות והערות">
            <Badge badgeContent={route === 'decisions' ? 0 : unseen} color="secondary"><ListAltIcon /></Badge>
          </IconButton>
          <IconButton color="inherit" href="#calendar" title="יומן מעקב"><CalendarMonthIcon /></IconButton>
          {me.role === 'admin' && <IconButton color="inherit" href="#admin" title="עדכון נתונים והגדרות"><SettingsIcon /></IconButton>}
          <IconButton color="inherit" onClick={logout} title="יציאה"><LogoutIcon /></IconButton>
        </Toolbar>
      </AppBar>
      {import.meta.env.VITE_DEMO && (
        <Alert severity="info" sx={{ borderRadius: 0 }}>
          גרסת תצוגה: שלבים מהדוח של 03/12, שעות וחשבונות מהייצוא של 14/12. אפשר לנסות החלטות, אבל הן לא נשמרות.
        </Alert>
      )}
      {route === 'admin' && me.role === 'admin' ? <Admin />
        : route === 'decisions' ? <DecisionsPage me={me} />
        : route === 'calendar' ? <CalendarPage me={me} />
        : <Board me={me} />}
      {projectId && <ProjectDialog id={projectId} me={me} />}
    </>
  )
}
