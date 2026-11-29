import { ctx } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes'); await page.waitForTimeout(800)
await page.getByRole('button', { name: /创建班级/ }).click(); await page.waitForTimeout(500); await shot('t04-create-class-dialog'); console.log(await page.locator('[role=dialog], dialog, form').first().innerText().catch(()=>'')) 
// try submitting empty
await page.getByRole('button', { name: /^创建$|确定|创建班级/ }).last().click(); await page.waitForTimeout(500); await shot('t05-create-empty'); console.log('---', await text())
await page.locator('input').first().fill('三年级二班')
await page.getByRole('button', { name: /^创建$|确定|创建班级/ }).last().click(); await page.waitForTimeout(1200); await shot('t06-after-create'); console.log('---', page.url(), await text())
await done()
