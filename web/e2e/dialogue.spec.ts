import { expect, test } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, teacherApi } from './helpers'

// Exercise an actual staged page. Synthetic audio and local uploads only.
test.skip(!process.env.E2E_PREVIEW || !!process.env.E2E_REMOTE, 'local preview assets and disposable API required')
test.beforeAll(async () => { await startApi(); await ensureTeacher() })
test.afterAll(stopApi)
test.use({ serviceWorkers: 'block' })
for (const assigned of [false, true]) {
  test(`hear, take, replay and continue a dialogue (task=${assigned})`, async ({ page, request, browser }) => {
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
        // Simulate a device that ignores the requested mono channel.
        destination.channelCount = 2
        const oscillator = ctx.createOscillator()
        oscillator.frequency.value = 230
        oscillator.connect(destination)
        oscillator.start()
        return destination.stream
      } })
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const turns = page.locator('.preview-hotspot[data-first=true][data-sentence-id*="-bubble1-"]')
    const openBubble = async () => {
      await turns.first().scrollIntoViewIfNeeded({timeout: 12000})
      const position = await turns.first().evaluate(el => {
        const b = el.getBoundingClientRect()
        for (let y = 2; y < b.height - 1; y += 2)
          for (let x = 2; x < b.width - 1; x += 2)
            if (document.elementFromPoint(b.x + x, b.y + y)?.closest('button') === el) return { x, y }
        throw Error('no sentence target')
      })
      await turns.first().click({ position, timeout: 5000 })
    }
    await openBubble()
    await expect(page.getByText('轮到你啦')).toBeVisible()
    await button('跟读').click()
    await expect(button('读好了')).toBeVisible()
    await page.waitForTimeout(1300)
    await button('读好了').click({ timeout: 3000 })
    await expect(button('暂停')).toBeVisible()
    await expect(turns.nth(1)).toHaveAttribute('data-active', 'true')
    await expect(button('跟读')).toBeVisible()
    const path = '/students/' + student.id + '/recordings'
    await expect.poll(async () => (await teacher.get(path)).items[0]?.textId).toBe('page:' + (task ? task.id : ''))
    if (task) {
      const detail = await browser.newPage({ viewport: { width: 1180, height: 690 } })
      try {
        await teacherApi(detail.request)
        await detail.goto('/teacher/tasks/' + task.id + '/students/' + student.id)
        await expect(detail.getByRole('button', { name: '全部播放' })).toBeVisible()
        await expect(detail.getByRole('button', { name: '原音' }).first()).toBeVisible()
        await expect(detail.getByRole('button', { name: '跟读', exact: true })).toBeVisible()
        if (process.env.RECORD_SHOTS) await detail.screenshot({ path: process.env.RECORD_SHOTS + '/task.png' })
        await detail.getByRole('button', { name: '全部播放' }).click()
        await expect.poll(() => detail.locator('audio').last().evaluate(el => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
      } finally { await detail.close() }
    }
    await button('关闭卡片').click()
    await openBubble()
    await expect(button('重录')).toBeVisible()
    await button('听自己').click()
    await button('暂停').click()
    await expect(turns.first()).toHaveAttribute('data-active', 'true')
  })
}
