import { ctx } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes'); await page.waitForTimeout(800)
await page.getByText('进入班级').click(); await page.waitForTimeout(1000); await shot('t07-students-empty'); console.log(page.url(), await text())
const btns = await page.getByRole('button').allInnerTexts(); console.log('BUTTONS', btns)
await done()
