import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const tag = process.argv[2]
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/students'); await page.waitForTimeout(1200)
await shot(`t-${tag}-students`); console.log((await text()).split('学生列表').pop())
await done()
