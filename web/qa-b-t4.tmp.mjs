import { ctx } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/students'); await page.waitForTimeout(800)
const dlg = () => page.locator('[role=dialog]').last()
async function add(sn, name, pw, tag) {
  await page.getByRole('button', { name: /添加学生/ }).first().click(); await page.waitForTimeout(400)
  await dlg().getByLabel('学号').fill(sn); await dlg().getByLabel('显示名').fill(name)
  if (pw) { await dlg().getByText('手动填写').click(); await dlg().getByLabel('密码').fill(pw) }
  await dlg().getByRole('button', { name: '添加' }).click(); await page.waitForTimeout(900)
  await shot(tag); console.log('---', tag, await dlg().innerText())
  const t = await dlg().innerText()
  if (t.includes('学生已添加')) await dlg().getByRole('button', { name: '完成' }).click(); else await dlg().getByRole('button', { name: '取消' }).click()
  await page.waitForTimeout(400)
}
await add('qa001', '安安', null, 't08-add-A')
await add('qa002', '贝贝', 'Bei123', 't09-add-B-manualpw')
await add('qa001', '重复', null, 't10-add-dup')
await add('qa 003', '空格', null, 't11-add-badchars')
await add('qa003', '', null, 't11b-add-noname')
await add('qa003', '程程', 'ab', 't11c-add-shortpw')
await add('qa003', '程程', null, 't12-add-C')
await page.waitForTimeout(500); await shot('t13-students-list'); console.log(await text())
await done()
