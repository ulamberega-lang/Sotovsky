import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CacheProvider } from '@emotion/react'
import createCache from '@emotion/cache'
import { prefixer } from 'stylis'
import rtlPlugin from 'stylis-plugin-rtl'
import { ThemeProvider, createTheme, CssBaseline } from '@mui/material'
import App from './App.jsx'

const cache = createCache({ key: 'rtl', stylisPlugins: [prefixer, rtlPlugin] })
// Palette taken from the office's field: water infrastructure. Deep pipe-ink for structure,
// a water teal for progress, amber for "time to invoice". No shadows: thin rules carry the structure.
const ink = '#123047', water = '#1C7287', amber = '#B7791F', line = '#D5DEE4', muted = '#5A6B78'
const theme = createTheme({
  direction: 'rtl',
  typography: {
    fontFamily: '"IBM Plex Sans Hebrew", Arial, sans-serif',
    h5: { fontWeight: 700, letterSpacing: '-0.01em' },
    h6: { fontWeight: 700 },
    button: { fontWeight: 600 },
  },
  palette: {
    primary: { main: ink }, secondary: { main: water }, warning: { main: amber }, success: { main: '#2E7D5B' },
    text: { primary: ink, secondary: muted }, divider: line,
    background: { default: '#EEF2F4', paper: '#FFFFFF' },
  },
  shape: { borderRadius: 8 },
  components: {
    MuiCard: { defaultProps: { variant: 'outlined' }, styleOverrides: { root: { borderColor: line } } },
    MuiPaper: { styleOverrides: { outlined: { borderColor: line } } },
    MuiAppBar: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundColor: ink } } },
    MuiChip: { styleOverrides: { root: { borderRadius: 6, fontWeight: 500 } } },
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 12 } } },
    MuiTableCell: { styleOverrides: { head: { color: muted, fontWeight: 600 } } },
    MuiCssBaseline: { styleOverrides: { body: { fontVariantNumeric: 'tabular-nums' } } },
  },
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <CacheProvider value={cache}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <App />
      </ThemeProvider>
    </CacheProvider>
  </StrictMode>,
)
