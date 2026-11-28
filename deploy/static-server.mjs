// Prototype-only static file server with SPA fallback (no dependencies, Node >= 18).
// Phase B replaces this with nginx (TLS) in front of the Go service.
import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'

const ROOT = resolve(process.argv[2] ?? './dist')
const PORT = Number(process.env.PORT ?? 33010)
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.webp': 'image/webp',
  '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon',
}

function fileFor(urlPath) {
  const p = normalize(decodeURIComponent(urlPath.split('?')[0]))
  const f = join(ROOT, p)
  if (!f.startsWith(ROOT)) return null
  try {
    if (statSync(f).isFile()) return f
  } catch {}
  return null
}

createServer((req, res) => {
  let f = fileFor(req.url ?? '/')
  const isAsset = /\.[a-z0-9]+$/i.test((req.url ?? '').split('?')[0])
  if (!f && isAsset) {
    res.writeHead(404).end('not found')
    return
  }
  f ??= join(ROOT, 'index.html')
  const hashed = /\.[0-9a-f]{8,}\.|\/assets\//.test(f)
  res.writeHead(200, {
    'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream',
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  })
  createReadStream(f).pipe(res)
}).listen(PORT, () => console.log(`serving ${ROOT} on :${PORT}`))
