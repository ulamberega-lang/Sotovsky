import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CacheProvider } from '@emotion/react'
import createCache from '@emotion/cache'
import { prefixer } from 'stylis'
import rtlPlugin from 'stylis-plugin-rtl'
import { ThemeProvider, createTheme, CssBaseline } from '@mui/material'
import App from './App.jsx'

const cache = createCache({ key: 'rtl', stylisPlugins: [prefixer, rtlPlugin] })
const theme = createTheme({
  direction: 'rtl',
  typography: { fontFamily: 'Assistant, Arial, sans-serif' },
  palette: { primary: { main: '#1f4e79' }, background: { default: '#f4f6f9' } },
  shape: { borderRadius: 10 },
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
