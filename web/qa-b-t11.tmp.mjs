import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/assignments'); await page.waitForTimeout(1000)
const dlg = () => page.locator('[role=dialog]').last()
await page.getByRole('button', { name: /布置任务/ }).click(); await page.waitForTimeout(500); await shot('t30-assign-dialog'); console.log(await dlg().innerHTML().then(h=>h.length), await dlg().innerText())
console.log(await dlg().locator('input,select').evaluateAll(els => els.map(e => e.outerHTML.slice(0,200))))
await done()
