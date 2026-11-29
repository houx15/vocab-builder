import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const [who, sn, pw, offH, tag] = process.argv.slice(2)
const { page, shot, done, text } = await ctx(who, { fresh: true, offsetMs: Number(offH) * 3600e3 })
const unlock = async () => { const s = page.getByRole('button', { name: /开始 ▶/ }); await s.waitFor({ timeout: 10000 }); await s.click({ force: true }) }
await page.goto('/login')
await page.locator('input[autocomplete=username]').fill(sn); await page.locator('input[type=password]').fill(pw)
await page.getByRole('button', { name: '登录' }).click(); await unlock(); await page.waitForTimeout(2000)
await shot(`${tag}-home`); console.log('HOME:', await text())
await page.goto('/review'); await unlock(); await page.waitForTimeout(2500)
await shot(`${tag}-review-open`); console.log('REVIEW:', await text())
const go = page.getByRole('button', { name: /开始 →/ }); if (await go.count()) { await go.click(); await page.waitForTimeout(6000) }
await shot(`${tag}-relearn-1`); console.log('RL1:', await text()); console.log(await page.locator('main').innerHTML().then(h => h.slice(0, 3000)))
await done()
