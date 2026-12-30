import { expect, test } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, teacherApi } from './helpers'

// Exercise an actual staged page. No microphone permissions or uploaded recordings.
test.skip(!process.env.E2E_PREVIEW || !!process.env.E2E_REMOTE, 'local preview assets and disposable API required')
test.beforeAll(async () => { await startApi(); await ensureTeacher() })
test.afterAll(stopApi)
test.use({ serviceWorkers: 'block' })
for (const assigned of [false, true]) {
  test(`hear, take, replay and continue a dialogue (task=${assigned})`, async ({ page, request }) => {
    const book = 'pep-test-g7a'
    const unitId = book + '-s1'
    const teacher = await teacherApi(request)
    const studentNumber = 'dialog-' + Date.now()
    const password = crypto.randomUUID()
    const { student } = await teacher.post('/students', { studentNumber, password, displayName: '试读', bookIds: [book] })
    const task = assigned && await teacher.post('/tasks', {
      requestId: crypto.randomUUID(), studentIds: [student.id], units: [{ unitId, modules: ['read'] }],
      dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    })
    await page.goto('/login')
    await page.locator('input[autocomplete=username]').fill(studentNumber)
    await page.locator('input[type=password]').fill(password)
    await page.getByRole('button', { name: '登录' }).click()
    await page.locator('[data-sprout-option="sprout2"]').click()
    await page.getByRole('button', { name: /种下/ }).click()
    await page.waitForURL('**/home')
    await page.goto(`/books/${book}/preview?unit=${unitId}${task ? '&task=' + task.id : ''}`)
    await page.evaluate(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
        const ctx = new AudioContext()
        await ctx.resume()
        const destination = ctx.createMediaStreamDestination()
        const oscillator = ctx.createOscillator()
        oscillator.frequency.value = 230
        oscillator.connect(destination)
        oscillator.start()
        return destination.stream
      } })
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const turns = page.locator('.preview-hotspot[data-first=true][data-sentence-id*="-bubble1-"]')
    await turns.first().click()
    await expect(page.getByText('轮到你啦')).toBeVisible()
    await button('跟读').click()
    await expect(button('读好了')).toBeVisible()
    await page.waitForTimeout(1300)
    await button('读好了').click()
    await expect(button('暂停')).toBeVisible()
    await expect(turns.nth(1)).toHaveAttribute('data-active', 'true')
    await expect(button('跟读')).toBeVisible()
    await button('关闭卡片').click()
    await turns.first().click()
    await expect(button('重录')).toBeVisible()
    await button('听自己').click()
    await button('暂停').click()
    await expect(turns.first()).toHaveAttribute('data-active', 'true')
  })
}
