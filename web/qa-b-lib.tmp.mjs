import { chromium } from '@playwright/test'
import fs from 'node:fs'
export const BASE = 'http://127.0.0.1:8092'
export const OUT = '/private/tmp/claude-501/qa-b'
const ws = fs.readFileSync(OUT + '/bs.log', 'utf8').trim()
export async function ctx(kind, opts = {}) {
  const b = await chromium.connect(ws)
  const state = `${OUT}/state-${kind}.json`
  const vp = kind === 'teacher' ? { width: 1280, height: 800 } : { width: 1024, height: 768 }
  const c = await b.newContext({ viewport: vp, baseURL: BASE, storageState: fs.existsSync(state) && !opts.fresh ? state : undefined, locale: 'zh-CN', timezoneId: 'America/New_York' })
  const page = await c.newPage()
  if (opts.offsetMs) await page.clock.install({ time: new Date(Date.now() + opts.offsetMs) })
  const logs = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()) })
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message))
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }); console.log('shot', name) }
  const done = async () => { await c.storageState({ path: state }); if (logs.length) console.log('CONSOLE:', logs.slice(0, 15).join('\n')); await c.close(); await b.close() }
  const text = async () => (await page.locator('body').innerText())
  return { b, c, page, shot, done, text }
}
