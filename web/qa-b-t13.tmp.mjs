import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const tag = process.argv[2] || 'p0'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/data'); await page.waitForTimeout(1500)
await shot(`d-${tag}-dashboard`); console.log(await text())
const tabs = await page.getByRole('tab').allInnerTexts().catch(()=>[]); console.log('TABS', tabs, await page.getByRole('button').allInnerTexts())
await done()
