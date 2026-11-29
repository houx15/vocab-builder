import { ctx } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher', { fresh: true })
await page.goto('/teacher/login'); await shot('t01-login')
console.log(await text())
await page.locator('input').first().fill('qa'); await page.locator('input[type=password]').fill('wrong')
await page.locator('button[type=submit], button:has-text("登录")').first().click(); await page.waitForTimeout(800); await shot('t02-login-fail'); console.log('---', await text())
await page.locator('input[type=password]').fill('qa-teacher-pass')
await page.locator('button[type=submit], button:has-text("登录")').first().click(); await page.waitForTimeout(1200); await shot('t03-classes-empty'); console.log('---', page.url(), await text())
await done()
