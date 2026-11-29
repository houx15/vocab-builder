import { ctx, OUT } from './qa-b-lib.tmp.mjs'
import { expect } from '@playwright/test'
// usage: who sn pw offsetHours tag wrongWordIds(comma) [stopAt=basket|done]
const [who, sn, pw, offH, tag, wrongS = '', stopAt = 'basket'] = process.argv.slice(2)
const wrong = new Set(wrongS.split(',').filter(Boolean).map(x => 'tb1-g3a-u1-w' + x))
const { page, shot, done, text } = await ctx(who, { fresh: true, offsetMs: Number(offH) * 3600e3 })
const unlock = async () => { const s = page.getByRole('button', { name: /开始 ▶/ }); await s.waitFor({ timeout: 10000 }); await s.click({ force: true }) }
await page.goto('/login')
await page.locator('input[autocomplete=username]').fill(sn); await page.locator('input[type=password]').fill(pw)
await page.getByRole('button', { name: '登录' }).click(); await unlock(); await page.waitForTimeout(2000)
await shot(`${tag}-home`); console.log('HOME:', await text())
const manifest = await (await page.request.get(`/api/v1/content/units/tb1-g3a-u1/manifest`)).json()
const pack = await (await page.request.get(manifest.packUrl)).json()
const textOf = new Map(pack.words.map((w) => [w.id, w.text]))
const card = page.getByText(/今天要复习/)
if (!(await card.count())) { console.log('no review card'); await done(); process.exit(0) }
await card.first().click(); await page.waitForTimeout(1500)
let n = 0
for (;;) {
  const mc = page.getByTestId('mc')
  try { await mc.waitFor({ timeout: 4000 }) } catch { break }
  const wordId = await mc.getAttribute('data-word-id'); const kind = await mc.getAttribute('data-mc')
  const key = kind === 'listen_spelling' ? textOf.get(wordId) : wordId
  if (n === 0) await shot(`${tag}-q1-${kind}`)
  if (wrong.has(wordId)) {
    const opts = await mc.locator('[data-option]').evaluateAll(els => els.map(e => e.getAttribute('data-option')))
    const bad = opts.find(o => o !== key); await mc.locator(`[data-option="${bad}"]`).click()
    await page.waitForTimeout(300); await shot(`${tag}-wrong-${textOf.get(wordId)}`)
    console.log('WRONG', wordId, kind, 'picked', bad)
  } else { await mc.locator(`[data-option="${key}"]`).click(); console.log('ok', wordId, kind) }
  await expect(page.getByTestId('mc').and(page.locator(`[data-word-id="${wordId}"]`))).toHaveCount(0, { timeout: 6000 })
  n++
}
await page.waitForTimeout(1200); await shot(`${tag}-after-quiz`); console.log('AFTER:', await text())
await done()
