import { expect, test } from '@playwright/test'
import { ensureTeacher, REMOTE, startApi, stopApi, studentLogin, teacherApi, unlock } from './helpers'

test.skip(!!REMOTE || process.env.E2E_PWA !== '1' || !!process.env.E2E_CONTENT, 'run E2E_PWA=1 scripts/e2e.sh offline.spec on local tb1')
test.beforeAll(async () => { await startApi(); await ensureTeacher() })
test.afterAll(stopApi)

test('installed app resumes a cached unit offline and syncs the next attempt on reconnect', async ({ request, page, context }) => {
  const teacher = await teacherApi(request)
  const studentNumber = 'qa-offline-' + Date.now()
  await teacher.post('/students', { studentNumber, displayName: '小禾', password: 'pass1' })
  await studentLogin(page, studentNumber, 'pass1')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 })
  await page.goto('/unit/tb1-g3a-u1')
  await unlock(page)
  await expect(page.locator('[data-stage="S1"]')).toBeVisible({ timeout: 20000 })
  await expect(page.getByLabel('原型：跳转')).toHaveCount(0)
  await context.setOffline(true)
  await page.reload()
  await unlock(page)
  await expect(page.getByText(/网络断开了/)).toBeVisible()
  await expect(page.locator('[data-stage="S1"]')).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: /下一个/ }).click()
  await expect(page.locator('[data-stage="S2"]')).toBeVisible()
  const synced = page.waitForResponse((r) => r.url().endsWith('/me/attempts:batch') && r.ok(), { timeout: 15000 })
  await context.setOffline(false)
  expect((await (await synced).json()).acceptedIds.length).toBeGreaterThan(0)
  await expect(page.getByText(/网络断开了/)).toHaveCount(0)
})
