import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('stuA')
await page.goto('/home'); await page.waitForTimeout(800)
const st = page.getByRole('button', { name: /开始 ▶/ }); if (await st.count()) { await st.click({ force: true }); await page.waitForTimeout(1500) }
await page.getByRole('button', { name: '退出' }).click(); await page.waitForTimeout(1000); console.log(page.url())
console.log('LS after logout', await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage)))))
await page.locator('input[autocomplete=username]').fill('qa003'); await page.locator('input[type=password]').fill('d46xx')
await page.getByRole('button', { name: '登录' }).click(); await page.getByRole('button', { name: /开始 ▶/ }).click({ force: true }); await page.waitForTimeout(1500)
await page.goto('/collection'); await page.waitForTimeout(500); const s2 = page.getByRole('button', { name: /开始 ▶/ }); if (await s2.count()) { await s2.click({ force: true }) } await page.waitForTimeout(2000)
await shot('s12-collection-C-on-A-device'); console.log(await text())
await page.goto('/home'); await page.waitForTimeout(500); const s3 = page.getByRole('button', { name: /开始 ▶/ }); if (await s3.count()) { await s3.click({ force: true }) } await page.waitForTimeout(1500)
await page.getByRole('button', { name: '退出' }).click(); await page.waitForTimeout(800)
await done()
