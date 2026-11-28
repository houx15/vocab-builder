// Screenshot every screen of the prototype at a desktop and a tablet-portrait viewport.
// Usage: node scripts/walkthrough.mjs [baseUrl] [outDir]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const BASE = process.argv[2] ?? 'http://localhost:5173'
const OUT = process.argv[3] ?? 'walkthrough'
mkdirSync(OUT, { recursive: true })

const viewports = { desktop: { width: 1024, height: 768 }, tablet: { width: 820, height: 1180 } }
const browser = await chromium.launch()
const errors = []
for (const [vpName, vp] of Object.entries(viewports)) {
  const page = await browser.newPage({ viewport: vp, hasTouch: vpName === 'tablet' })
  page.on('pageerror', (e) => errors.push(`${vpName}: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && errors.push(`${vpName} console: ${m.text()}`))
  const shot = (name) => page.screenshot({ path: `${OUT}/${vpName}-${name}.png` })

  await page.goto(BASE + '/login')
  await shot('01-login')
  await page.fill('input[autocomplete=username]', '1001')
  await page.fill('input[type=password]', 'abcd')
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForTimeout(400)
  await shot('02-start')
  await page.getByRole('button', { name: /开始 ▶/ }).click({ force: true })
  await page.waitForTimeout(800)
  await shot('03-home')

  await page.goto(BASE + '/unit/tb1-g3a-u1')
  await page.getByRole('button', { name: /开始 ▶/ }).click({ force: true }).catch(() => {})
  await page.waitForSelector('[aria-label="原型：跳转"]', { timeout: 20000 })
  await page.click('[aria-label="原型：跳转"]', { force: true })
  const items = await page.locator('ol li button').allInnerTexts()
  await page.keyboard.press('Escape')
  await page.mouse.click(5, 5)
  const seen = new Set()
  for (let i = 0; i < items.length; i++) {
    const kind = items[i].replace(/^\d+\.\s*/, '').split('·')[0].trim().split(/\s+/).pop()
    const key = kind + (items[i].includes('第2轮') ? '2' : '') + (items[i].match(/Let's talk|Read and write/)?.[0] ?? '')
    if (seen.has(key)) continue
    seen.add(key)
    await page.click('[aria-label="原型：跳转"]', { force: true })
    await page.locator('ol li button').nth(i).click({ force: true })
    await page.waitForTimeout(2500)
    await shot(`10-step${String(i + 1).padStart(2, '0')}-${key.replace(/[^\w一-龥]+/g, '_')}`)
  }
  await page.goto(BASE + '/review')
  await page.getByRole('button', { name: /开始 ▶/ }).click({ force: true }).catch(() => {})
  await page.waitForTimeout(1500)
  await shot('20-review')
  await page.goto(BASE + '/collection')
  await page.getByRole('button', { name: /开始 ▶/ }).click({ force: true }).catch(() => {})
  await page.waitForTimeout(800)
  await shot('21-collection')
  await page.goto(BASE + '/unit/tb1-g3a-u1/complete')
  await page.getByRole('button', { name: /开始 ▶/ }).click({ force: true }).catch(() => {})
  await page.waitForTimeout(1800)
  await shot('22-complete')

  await page.goto(BASE + '/teacher')
  await page.waitForTimeout(600)
  await shot('30-teacher-entry')
  await page.close()
}
await browser.close()
console.log(errors.length ? 'ERRORS:\n' + [...new Set(errors)].join('\n') : 'no page errors')
