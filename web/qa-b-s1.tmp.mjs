import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('stuC', { fresh: true })
await page.goto('/login'); await page.waitForTimeout(800); await shot('s01-login'); console.log(await text())
await page.locator('input[autocomplete=username]').fill('qa003'); await page.locator('input[type=password]').fill('wrong1')
await page.getByRole('button', { name: '登录' }).click(); await page.waitForTimeout(1000); await shot('s02-login-fail'); console.log('---', await text())
await page.locator('input[type=password]').fill('D46XX')
await page.getByRole('button', { name: '登录' }).click(); await page.waitForTimeout(1500); await shot('s03-start'); console.log('---', page.url(), await text())
await page.getByRole('button', { name: /开始 ▶/ }).click({ force: true }); await page.waitForTimeout(2000); await shot('s04-home-C-day0'); console.log('---', page.url(), await text())
await done()
