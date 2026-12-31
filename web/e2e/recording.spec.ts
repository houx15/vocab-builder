import { expect, test } from '@playwright/test'
import { ensureTeacher, REMOTE, startApi, stopApi, teacherApi } from './helpers'

test.skip(!!REMOTE || !!process.env.E2E_CONTENT || process.env.E2E_PWA === '1', 'local practice pack')
test.use({ ...(process.env.E2E_CHROME ? { channel: 'chrome' } : {}), viewport: { width: 1180, height: 690 } })
test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(stopApi)

test('quick next keeps the accepted take and offline retries replace only the same sentence', async ({
  page,
  browser,
  request,
}) => {
  const teacher = await teacherApi(request)
  const studentNumber = 'qa-rec-' + Date.now()
  const password = crypto.randomUUID().slice(0, 8)
  const { student } = await teacher.post('/students', { studentNumber, displayName: '演示', password })
  page.setDefaultTimeout(12000)
  await page.goto('/login')
  await page.locator('input[autocomplete=username]').fill(studentNumber)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await page.locator('[data-sprout-option="sprout2"]').click()
  await page.getByRole('button', { name: /种下/ }).click()
  await page.waitForURL('**/home')
  await page.goto('/unit/tb1-g3a-u1')
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const ctx = new AudioContext()
        await ctx.resume()
        const destination = ctx.createMediaStreamDestination()
        destination.channelCount = 1
        const oscillator = ctx.createOscillator()
        oscillator.frequency.value = 230
        oscillator.connect(destination)
        oscillator.start()
        return destination.stream
      },
    })
  })
  await page.getByLabel('原型：跳转').click({ timeout: 15000 })
  await page
    .locator('ol li button', { hasText: /一起读/ })
    .first()
    .click()
  await page.getByRole('button', { name: '跟读', exact: true }).click()
  const path = '/students/' + student.id + '/recordings'
  const shot = async (name: string, p = page) => {
    if (process.env.RECORD_SHOTS) await p.screenshot({ path: process.env.RECORD_SHOTS + '/' + name + '.png' })
  }
  const record = page.locator('.read-along .read-pill').first()
  await expect(record).toBeVisible()
  await expect(page.getByText('跟读的录音，老师能听到')).toBeVisible()
  await shot('ready')
  await record.click()
  await expect(record).toHaveText('读好了')
  await record.click()
  await expect(page.getByText(/没听清/)).toBeVisible()
  await expect(page.getByText('暂停', { exact: true })).toHaveCount(0)
  expect((await teacher.get(path)).items).toHaveLength(0)
  await record.click()
  await page.waitForTimeout(1400)
  await record.click()
  await page.getByRole('button', { name: /下一句/ }).click()
  await expect.poll(async () => (await teacher.get(path)).items.length).toBe(1)
  const quick = (await teacher.get(path)).items[0].id
  for (const offline of [false, true]) {
    await record.click()
    await expect(record).toHaveText('读好了')
    await page.waitForTimeout(1600)
    await shot('pupil')
    if (offline) await page.context().setOffline(true)
    await record.click()
    await expect(page.getByText('暂停', { exact: true })).toBeVisible()
    await expect(page.getByText('听自己', { exact: true })).toBeVisible()
    if (!offline) await expect.poll(async () => (await teacher.get(path)).items.length).toBe(2)
  }
  const first = (await teacher.get(path)).items.find((item: { id: string }) => item.id !== quick).id
  const ctx = page.context()
  await page.close()
  await ctx.setOffline(false)
  const reopened = await ctx.newPage()
  await reopened.goto('/home')
  await expect.poll(async () => (await teacher.get(path)).items.map((item: { id: string }) => item.id)).not.toContain(first)
  const items = (await teacher.get(path)).items
  expect(items).toHaveLength(2)
  expect(items.map((item: { id: string }) => item.id)).toContain(quick)
  const aac = await reopened.evaluate(() =>
    ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'].some((type) => MediaRecorder.isTypeSupported(type)),
  )
  expect(items[0].playUrl).toContain(aac ? '.m4a' : '.wav')
  const detail = await browser.newPage({ viewport: { width: 1180, height: 690 } })
  try {
    detail.setDefaultTimeout(10000)
    detail.on('pageerror', (e) => console.log(e.name, e.message.slice(0, 120)))
    await teacherApi(detail.request)
    await detail.goto('/teacher/students/' + student.id)
    await expect(detail.getByRole('button', { name: '自学跟读录音' })).toBeVisible({ timeout: 8000 })
    await detail.getByRole('button', { name: '自学跟读录音' }).click()
    const play = detail.getByRole('button', { name: '全部播放' })
    await play.scrollIntoViewIfNeeded()
    await play.evaluate((el) => el.closest('section')?.scrollIntoView())
    await shot('teacher', detail)
    for (const button of [play, detail.getByRole('button', { name: '原音' }).first()]) {
      await button.click()
      await expect
        .poll(() =>
          detail
            .locator('audio')
            .last()
            .evaluate((el) => (el as HTMLAudioElement).currentTime),
        )
        .toBeGreaterThan(0)
      await expect
        .poll(() =>
          detail
            .locator('audio')
            .last()
            .evaluate((el) => (el as HTMLAudioElement).ended),
        )
        .toBe(true)
    }
  } finally {
    await detail.close()
  }
})

test('missing spellings go on confirmed lines or below the sheet', async ({ page }) => {
  await teacherApi(page.request)
  const id = crypto.randomUUID()
  const photo = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 1000
    c.height = 630
    const g = c.getContext('2d')!
    g.fillStyle = '#fffef9'
    g.fillRect(0, 0, 1000, 630)
    for (let i = 0; i < 3; i++) {
      g.strokeStyle = '#c3c8bf'
      g.strokeRect(30, 25 + i * 190, 940, 190)
      g.fillStyle = '#495951'
      g.font = '30px sans-serif'
      g.fillText(i + 1 + '.', 55, 100 + i * 190)
      g.font = '52px "Chalkboard SE", sans-serif'
      g.fillText(['lamp', '', 'moonz'][i], 160, 115 + i * 190)
    }
    return c.toDataURL('image/jpeg').split(',')[1]
  })
  await page.route('**/api/v1/dictations/' + id, (r) =>
    r.fulfill({
      json: {
        id,
        automatic: true,
        displayName: '演示',
        status: 'published',
        photos: [photo],
        comment: '',
        words: ['lamp', 'star', 'moon', 'cloud'].map((text, i) => ({ wordId: String(i), text, pos: '', zh: '' })),
        verdicts: ['correct', 'blank', 'wrong', 'blank'].map((spelling) => ({
          spelling,
          pos: 'correct',
          meaning: 'correct',
        })),
        boxes: [0, 1, 2].map((i) => ({ page: 0, x: 157, y: 110 + i * 301, width: 170, height: 82 })),
      },
    }),
  )
  await page.goto('/teacher/dictation/review/' + id)
  await expect(page.locator('.paper-mark em', { hasText: 'star' })).toBeVisible()
  await expect(page.locator('.paper-loose', { hasText: 'cloud' })).toBeVisible()
  await page.locator('.paper-surface img').evaluate((el) => (el as HTMLImageElement).decode())
  await page
    .locator('.paper-loose')
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'end' }))
  if (process.env.RECORD_SHOTS) await page.screenshot({ path: process.env.RECORD_SHOTS + '/blank.png' })
  for (const i of [1, 3]) {
    await page.locator('[data-paper-index="' + i + '"]').click()
    await expect(page.getByRole('dialog', { name: '核对单词' })).toBeVisible()
    await page.getByRole('button', { name: '关闭', exact: true }).click()
  }
})
