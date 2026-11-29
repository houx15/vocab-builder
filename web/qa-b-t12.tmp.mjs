import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/assignments'); await page.waitForTimeout(1000)
const dlg = () => page.locator('[role=dialog]').last()
await page.getByRole('button', { name: /布置任务/ }).click(); await page.waitForTimeout(500)
await dlg().locator('input[type=date]').fill('2026-11-30')
await dlg().getByRole('button', { name: '发布' }).click(); await page.waitForTimeout(1200); await shot('t31-assignments-list'); console.log(await text())
// duplicate assignment
await page.getByRole('button', { name: /布置任务/ }).click(); await page.waitForTimeout(500)
await dlg().getByRole('button', { name: '发布' }).click(); await page.waitForTimeout(1200); await shot('t32-assign-dup'); console.log('---', await text())
await done()
