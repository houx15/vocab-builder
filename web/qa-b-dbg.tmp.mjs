setTimeout(() => { console.log("GLOBAL TIMEOUT"); process.exit(2) }, 100000)
import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('stuA', { fresh: true, offsetMs: 25 * 3600e3 })
const unlock = async () => { const s = page.getByRole('button', { name: /开始 ▶/ }); await s.waitFor({ timeout: 10000 }); await s.click({ force: true }) }
await page.goto('/login')
await page.locator('input[autocomplete=username]').fill('qa001'); await page.locator('input[type=password]').fill('nqs6m')
await page.getByRole('button', { name: '登录' }).click(); await unlock(); await page.waitForTimeout(1500)
await page.goto('/review'); await unlock(); await page.waitForTimeout(2500)
await page.getByRole('button', { name: /开始 →/ }).click()
await page.getByText('轮到你了').waitFor({ timeout: 30000 }); console.log('yourturn')
for (let k = 0; k < 8; k++) {
  const info = await page.locator('main .sticker button').evaluateAll(bs => bs.map(b => (b.getAttribute('aria-label') || b.innerText.replace(/\s+/g, '')) + (b.disabled ? '[d]' : '')))
  console.log(k, info, (await page.locator('main p').first().innerText()))
  const btns = page.locator('main .sticker button:not([aria-label])')
  const n = await btns.count()
  // click last enabled (pulsing?) one
  for (let i = 0; i < n; i++) { await btns.nth(i).click({ force: true, timeout: 2000 }).then(()=>console.log(' clicked', i)).catch(e => console.log(' err', i, e.message.split('\n')[0])); await page.waitForTimeout(1200) }
  if ((await page.locator('main p').first().innerText()).includes('读得真好')) break
}
await shot('dbg-s2'); console.log(await page.getByRole('button').allInnerTexts())
await done()
