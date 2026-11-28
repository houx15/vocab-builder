/// <reference types="vitest/config" />
import { createReadStream, existsSync, statSync, cpSync } from 'node:fs'
import { resolve, extname, normalize } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const CONTENT_DIR = resolve(import.meta.dirname, '../content')
const MIME: Record<string, string> = {
  '.json': 'application/json', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png',
}

// Prototype only: serves /content/* from the repo's content dir in dev and copies it into
// the build. In Phase B content is served via signed URLs from the Go service (spec 10.9).
function contentPlugin(): Plugin {
  return {
    name: 'vb-content',
    configureServer(server) {
      server.middlewares.use('/content', (req, res, next) => {
        const rel = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]))
        const file = resolve(CONTENT_DIR, '.' + rel)
        if (!file.startsWith(CONTENT_DIR) || !existsSync(file) || !statSync(file).isFile()) return next()
        res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream')
        createReadStream(file).pipe(res)
      })
    },
    closeBundle() {
      cpSync(CONTENT_DIR, resolve(import.meta.dirname, 'dist/content'), { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), contentPlugin()],
  server: { host: true, port: 5173 },
  test: { environment: 'jsdom' },
})
