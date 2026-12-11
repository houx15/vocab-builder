import { expect, test } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, studentLogin, teacherApi, unlock } from './helpers'

const books = ['pep-test-g3a', 'pep-test-g4a', 'pep-test-g5a', 'pep-test-g6a']
const content = (book: string) => `/content/pep-test/preview/${book}/index.json`

const mediaTimeout = process.env.E2E_REMOTE ? 25_000 : 5_000
test.setTimeout(process.env.E2E_REMOTE ? 240_000 : 65_000)
test.skip(!process.env.E2E_PREVIEW, 'requires published or locally staged textbook preview assets')
test.beforeAll(async () => { await startApi(); await ensureTeacher() })
test.afterAll(stopApi)

test('student opens each granted textbook, listens, and completes timed preview', async ({ page, request, browser, baseURL }, info) => {
  const teacher = await teacherApi(request)
  const number = `e2e-preview-${info.project.name}-${Date.now() % 100000}`
  await teacher.post('/students', { studentNumber: number, displayName: '点读测试', password: 'pass1', bookIds: books })
  await studentLogin(page, number, 'pass1')
  await page.getByRole('link', { name: '点读预习', exact: true }).click()
  const transcript = page.getByRole('region', { name: '点读课文' })
  const scan = page.getByRole('region', { name: '教材原页' })

  for (const [i, book] of books.entries()) {
    await page.getByRole('navigation', { name: '选择教材' }).getByRole('link').nth(i).click()
    await expect(page).toHaveURL(`/books/${book}/preview`)
    await expect(transcript.getByRole('button', { name: /^朗读 / }).first()).toBeVisible({ timeout: mediaTimeout })
    await expect(scan.getByRole('img')).toBeVisible()
    await expect.poll(() => scan.getByRole('img').evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: mediaTimeout }).toBeGreaterThan(0)
    // Use the transcript and its corresponding normalized source-page hotspot.
    await transcript.getByRole('button', { name: /^朗读 / }).first().click()
    await expect.poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.currentTime), { timeout: mediaTimeout }).toBeGreaterThan(0)
    const previous = await page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.src)
    const hotspot = scan.getByRole('button', { name: /^原页朗读 / }).last()
    await hotspot.evaluate((button: HTMLButtonElement) => button.click())
    await expect.poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.src)).not.toBe(previous)
    await expect.poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.currentTime), { timeout: mediaTimeout }).toBeGreaterThan(0)
  }

  await page.getByLabel(/^单元/).selectOption('1')
  await page.getByLabel(/^课文/).selectOption('1')
  await page.getByLabel(/^单词/).selectOption({ label: 'read · 阅读' })
  await expect(page.getByRole('region', { name: '单词卡' })).toBeVisible()
  const form = page.getByRole('button', { name: /read.*过去式/ })
  await form.click()
  await expect.poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.currentTime), { timeout: mediaTimeout }).toBeGreaterThan(0)
  await page.clock.install()
  await page.getByRole('button', { name: '开始自己读' }).click()
  await expect(page.getByRole('button', { name: '完成预习' })).toBeDisabled()
  await page.clock.fastForward(91_000)
  await page.getByRole('button', { name: '完成预习' }).click()
  await expect(page.getByText('已完成这段预习')).toBeVisible()
  await page.getByLabel(/^课文/).selectOption('0')
  await page.getByLabel(/^课文/).selectOption('1')
  await expect(page.getByText('已完成这段预习')).toBeVisible()

  const restricted = await browser.newContext({ baseURL })
  try {
    expect((await restricted.request.get(content(books[1]))).status()).toBe(401)
    await teacher.post('/students', { studentNumber: number + 'r', displayName: '权限测试', password: 'pass1', bookIds: [books[0]] })
    const login = await restricted.request.post('/api/v1/auth/student/login', {
      data: { studentNumber: number + 'r', password: 'pass1' },
    })
    expect(login.ok()).toBeTruthy()
    expect((await restricted.request.get(content(books[1]))).status()).toBe(403)
    expect((await restricted.request.get(content(books[0]), { maxRedirects: 0 })).status()).toBe(process.env.E2E_REMOTE ? 302 : 200)
    const child = await restricted.newPage()
    await child.goto(`/books/${books[1]}/preview`)
    await unlock(child)
    await expect(child.getByRole('alert')).toContainText('尚未开通')
  } finally {
    await restricted.close()
  }
})
