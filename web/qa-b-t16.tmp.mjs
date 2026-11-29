setTimeout(() => process.exit(2), 90000)
import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/data'); await page.waitForTimeout(1500)
console.log(page.url(), (await text()).slice(0,300)); await page.getByText('按掌握度').click(); await page.waitForTimeout(500)
const grid = page.locator('text=单词掌握情况').locator('..').locator('..')
await page.locator('button[title], [role=gridcell] button, td button').nth(14).click().catch(e=>console.log('cellclick', e.message.split('\n')[0]))
await page.waitForTimeout(600); await shot('d-p4-sorted-cell'); 
console.log(await page.locator('[role=tooltip], [role=dialog], [data-popover]').allInnerTexts())
const titles = await page.locator('button[title]').evaluateAll(b => b.slice(0, 30).map(x => x.title)); console.log(titles)
await done()
