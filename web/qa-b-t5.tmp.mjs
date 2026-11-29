import { ctx } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/students'); await page.waitForTimeout(800)
await page.getByRole('button', { name: /账号信息表/ }).click(); await page.waitForTimeout(1000); await shot('t14-credsheet-btn'); console.log(page.url(), await text())
await done()
