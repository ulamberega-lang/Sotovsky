import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// The preview build (VITE_DEMO=1) bundles an in-browser stand-in for the server.
const demo = !!process.env.VITE_DEMO
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { 'demo-api': fileURLToPath(new URL(demo ? './src/demo.js' : './src/demo-stub.js', import.meta.url)) },
  },
  server: { proxy: { '/api': 'http://localhost:3000' } },
})
