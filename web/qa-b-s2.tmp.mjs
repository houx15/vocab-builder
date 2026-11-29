import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const who = process.argv[2], tag = process.argv[3]
const { page, shot, done, text } = await ctx(who)
await page.goto('/collection'); await page.waitForTimeout(800)
const st = page.getByRole('button', { name: /开始 ▶/ }); if (await st.count()) { await st.click({ force: true }); await page.waitForTimeout(1500) }
await shot(tag); console.log(page.url(), await text())
await done()
