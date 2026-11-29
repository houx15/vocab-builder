import { ctx, OUT } from './qa-b-lib.tmp.mjs'
setTimeout(() => { console.log("GLOBAL TIMEOUT"); process.exit(2) }, 240000)
// who sn pw offH tag  [s5mode: perfect|hint] [onlyFirstN]
const [who, sn, pw, offH, tag, s5mode = 'perfect', maxWords = '99'] = process.argv.slice(2)
const { page, shot, done, text } = await ctx(who, { fresh: true, offsetMs: Number(offH) * 3600e3 })
const unlock = async () => { const s = page.getByRole('button', { name: /开始 ▶/ }); await s.waitFor({ timeout: 10000 }); await s.click({ force: true }) }
await page.goto('/login')
await page.locator('input[autocomplete=username]').fill(sn); await page.locator('input[type=password]').fill(pw)
await page.getByRole('button', { name: '登录' }).click(); await unlock(); await page.waitForTimeout(1500)
await page.goto('/review'); await unlock(); await page.waitForTimeout(2500)
const go = page.getByRole('button', { name: /开始 →/ }); if (await go.count()) await go.click()
let lastKey = '', shots = 0, wordsDone = 0, prevWord = ''
for (let step = 0; step < 200; step++) {
  await page.waitForTimeout(700)
  const body = await text()
  if (body.includes('今天的复习完成啦')) { await shot(`${tag}-done`); console.log('DONE:', body); break }
  const wm = body.match(/再学一次：(\S+)/); const w = wm ? wm[1] : ''
  if (w !== prevWord) { if (prevWord) wordsDone++; prevWord = w; if (wordsDone >= Number(maxWords)) { console.log('stopping after', wordsDone); await shot(`${tag}-stopped`); break } }
  const prompt = (await page.locator('main p').first().innerText().catch(() => '')).trim()
  const key = w + '|' + prompt
  if (key !== lastKey) { lastKey = key; console.log('STEP', key); await shot(`${tag}-${String(++shots).padStart(2, '0')}`) }
  const next = page.getByRole('button', { name: /下一个|继续|完成/ })
  if (await next.count() && await next.first().isEnabled()) { await next.first().click({ force: true }); continue }
  if (prompt.includes('轮到你了')) {
    const btns = page.locator('main .sticker button:not([aria-label])')
    const n = await btns.count()
    for (let i = 0; i < n; i++) { const b = btns.nth(i); if (await b.isEnabled().catch(() => false)) { await b.click({ timeout: 1000, force: true }).catch(() => {}); await page.waitForTimeout(900) } }
    continue
  }
  if (prompt.includes('拼读块拖进空格')) {
    const tiles = page.locator('main .flex.gap-5.flex-wrap.justify-center > div')
    const n = await tiles.count()
    for (let i = 0; i < n; i++) { await tiles.nth(i).click({ timeout: 1000, force: true }).catch(() => {}); await page.waitForTimeout(500); if (await page.getByRole('button', { name: /下一个/ }).count()) break }
    continue
  }
  if (prompt.includes('拼出整个单词') || prompt.includes('照着拼')) {
    if (s5mode === 'hint') { await page.keyboard.type('zzz', { delay: 20 }); await page.keyboard.press('Enter'); await page.waitForTimeout(900); await shot(`${tag}-s5-wrongtry-${w}`) }
    await page.keyboard.type(w, { delay: 30 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1500); await shot(`${tag}-s5-result-${w}`)
    continue
  }
}
await done()
