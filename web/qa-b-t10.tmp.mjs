import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/assignments'); await page.waitForTimeout(1000)
await shot('t29-assignments-empty'); console.log(await text()); console.log(await page.getByRole('button').allInnerTexts())
await done()
