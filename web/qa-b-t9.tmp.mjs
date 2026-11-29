import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/students'); await page.waitForTimeout(1000)
await shot('t24-students-6'); 
const dlg = () => page.locator('[role=dialog]').last()
const row = (sn) => page.locator('tr', { hasText: sn })
await row('qa001').getByRole('button', { name: '重置密码' }).click(); await page.waitForTimeout(400); await shot('t25-reset-dialog'); console.log(await dlg().innerText())
const btns = await dlg().getByRole('button').allInnerTexts(); console.log(btns)
await dlg().getByRole('button', { name: /重置|确认/ }).last().click(); await page.waitForTimeout(1000); await shot('t26-reset-result'); console.log('---', await dlg().innerText())
await dlg().getByRole('button', { name: /完成|关闭/ }).last().click().catch(()=>{}); await page.waitForTimeout(400)
await row('qa006').getByRole('button', { name: '改名' }).click(); await page.waitForTimeout(300); await dlg().locator('input').fill('方方方'); await dlg().getByRole('button', { name: '保存' }).click(); await page.waitForTimeout(700)
await row('qa005').getByRole('button', { name: '删除' }).click(); await page.waitForTimeout(400); await shot('t27-delete-confirm'); console.log('---', await dlg().innerText())
await dlg().getByRole('button', { name: '确认删除' }).click(); await page.waitForTimeout(1000); await shot('t28-after-delete'); console.log('---', await text())
await done()
