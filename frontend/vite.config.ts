import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

const backend = 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The one release number, shown in the footer.
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: {
    port: 5173,
    proxy: {
      '/run': {
        target: backend,
        ws: true,
        // /runs/:id is a page, a live socket and the stop request. Only the page belongs to this server.
        bypass: (req) => (req.method === 'GET' && req.headers.upgrade !== 'websocket' ? '/index.html' : undefined),
      },
      '/history': backend,
    },
  },
})
