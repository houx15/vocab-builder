import { expect, test } from '@playwright/test'
import { ensureTeacher, REMOTE, startApi, stopApi, studentLogin, teacherApi, unlock } from './helpers'

test.skip(!!REMOTE || !!process.env.E2E_CONTENT || process.env.E2E_PWA === '1', 'local tb1 development jump menu')
test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
})
test.beforeAll(async () => { await startApi(); await ensureTeacher() })
test.afterAll(stopApi)

test('a student records twice and the teacher plays the uploads from student details', async ({ page, browser, request }) => {
  const teacher = await teacherApi(request)
  const studentNumber = 'qa-rec-' + Date.now()
  const { student } = await teacher.post('/students', { studentNumber, displayName: '小禾', password: 'pass1' })
  await studentLogin(page, studentNumber, 'pass1')
  await page.goto('/unit/tb1-g3a-u1')
  await unlock(page)
  await page.getByLabel('原型：跳转').click({ timeout: 15000 })
  await page.locator('ol li button', { hasText: /一起读/ }).first().click()
  await page.getByRole('button', { name: '跟读', exact: true }).click()
  for (const name of ['开始录音', '再录一次']) {
    await page.getByRole('button', { name }).click()
    const stop = page.getByLabel('停止录音')
    await expect(stop).toBeVisible()
    await page.waitForTimeout(650) // capture enough audio for a playable recording
    const uploaded = page.waitForResponse(r => r.url().endsWith('/me/recordings') && r.request().method() === 'POST', { timeout: 10000 })
    await stop.click({ force: true })
    await expect(page.getByRole('button', { name: /听我的/ })).toBeVisible()
    expect((await uploaded).ok()).toBeTruthy()
  }
  const detail = await browser.newPage()
  try {
    await teacherApi(detail.request)
    await detail.goto('/teacher/students/' + student.id)
    const buttons = detail.getByRole('button', { name: /^跟读/ })
    await expect(buttons).toHaveCount(2)
    for (const play of await buttons.all()) {
      await play.click()
      await expect.poll(() => detail.locator('audio').first().evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0)
      await expect.poll(() => detail.locator('audio').first().evaluate((el: HTMLAudioElement) => el.ended)).toBe(true)
    }
  } finally {
    await detail.close()
  }
})
