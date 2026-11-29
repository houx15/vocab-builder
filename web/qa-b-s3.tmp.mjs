import { ctx, OUT } from './qa-b-lib.tmp.mjs'
import { expect } from '@playwright/test'
const { page, shot, done, text, c } = await ctx('stuA', { fresh: true })
await c.addInitScript(() => localStorage.setItem('vb.dev', '1'))
const unlock = async () => { const s = page.getByRole('button', { name: /开始 ▶/ }); await s.waitFor({ timeout: 10000 }); await s.click({ force: true }) }
await page.goto('/login')
await page.locator('input[autocomplete=username]').fill('qa001'); await page.locator('input[type=password]').fill('nqs6m')
await page.getByRole('button', { name: '登录' }).click(); await unlock(); await page.waitForTimeout(1000)
const manifest = await (await page.request.get(`/api/v1/content/units/tb1-g3a-u1/manifest`)).json()
const pack = await (await page.request.get(manifest.packUrl)).json()
const words = pack.words
console.log(words.map(w => w.id + ':' + w.text).join(' '))
await page.goto('/unit/tb1-g3a-u1'); await unlock(); await page.waitForTimeout(1500); await shot('s06-A-unit-start')
await page.getByRole('button', { name: /下一个/ }).click({ timeout: 30000 }); await page.waitForTimeout(800); await shot('s07-A-after-first-S1')
async function jumpTo(label) {
  await expect(page.locator('ol')).toHaveCount(0)
  await page.getByLabel('原型：跳转').click({ force: true })
  const item = page.locator('ol li button', { hasText: label })
  await expect(item).toHaveCount(1); await item.click(); await expect(page.locator('ol')).toHaveCount(0)
}
for (const w of words) {
  await jumpTo(new RegExp(`拼写 · ${w.text}$`))
  await expect(page.getByText(/一次就拼对了/)).toHaveCount(0)
  await expect(page.getByText('听读音，自己拼出整个单词')).toHaveCount(1)
  await page.keyboard.type(w.text, { delay: 20 }); await page.keyboard.press('Enter')
  await expect(page.getByText(/一次就拼对了/)).toBeVisible()
  if (w.text === 'said') await shot('s08-A-S5-correct')
}
await jumpTo(/完成$/)
await expect(page.getByText('单元完成！')).toBeVisible({ timeout: 20000 }); await page.waitForTimeout(1500); await shot('s09-A-unit-complete'); console.log(await text())
await page.goto('/home'); await unlock(); await page.waitForTimeout(1500); await shot('s10-A-home-day0'); console.log('---', await text())
await done()
