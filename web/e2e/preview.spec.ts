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

test('a new assignment suggests its exact first reading, then returns to that unit without locking other learners', async ({ page, request }, info) => {
  const teacher = await teacherApi(request)
  const number = `e2e-intro-${info.project.name}-${Date.now() % 100000}`
  const unitId = books[0] + '-u2'
  const studentIds: string[] = []
  for (const suffix of ['a', 'b']) {
    const created = await teacher.post('/students', {
      studentNumber: number + suffix, displayName: '预习' + suffix, password: 'pass1', bookIds: [books[0]],
    })
    studentIds.push(created.student.id)
  }
  await teacher.post('/assignments', { unitId, studentIds })
  await studentLogin(page, number + 'a', 'pass1')
  const intro = page.getByRole('link', { name: '先读课文', exact: true })
  await expect(intro).toHaveAttribute('href', `/books/${books[0]}/preview?unit=${unitId}`, { timeout: mediaTimeout })
  await expect(page.getByRole('link', { name: '直接学单词' })).toHaveAttribute('href', `/unit/${unitId}`)

  // If the book becomes unavailable between screens the assignment is still reachable.
  const url = '**' + content(books[0])
  await page.route(url, (route) => route.fulfill({ status: 503 }))
  await intro.click()
  await expect(page.getByRole('alert').getByRole('link', { name: '直接学单词' })).toHaveAttribute('href', `/unit/${unitId}`)
  await page.unroute(url)
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByLabel(/^单元/)).toHaveValue('1', { timeout: mediaTimeout })
  await expect(page.getByLabel(/^课文/)).toHaveValue('0')
  await expect(page.getByLabel(/^单元/).locator('option:checked')).toHaveText('Unit 2 Different families')
  await page.clock.install()
  await page.getByRole('button', { name: '开始自己读' }).click()
  await page.clock.fastForward(91_000)
  await page.getByRole('button', { name: '完成预习' }).click()
  await expect(page).toHaveURL(`/unit/${unitId}`)
  await page.goto('/home')
  await unlock(page)
  await expect(page.locator('.garden-action')).toHaveAttribute('href', `/unit/${unitId}`, { timeout: mediaTimeout })
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL('/login')
  await studentLogin(page, number + 'b', 'pass1')
  await expect(intro).toBeVisible({ timeout: mediaTimeout })
  await intro.click()
  await page.getByRole('link', { name: '跳过预习，直接学习' }).click({ timeout: mediaTimeout })
  await expect(page).toHaveURL(`/unit/${unitId}`)
})

test('teacher can switch off the suggested reading on a separate device without blocking the book', async ({browser,page}, info) => {
  test.skip(!!process.env.E2E_REMOTE, 'local disposable teacher only')
  const desk = await browser.newPage()
  const teacher = await teacherApi(desk.request)
  const number = 'rules-' + info.project.name + '-' + (Date.now() % 100000)
  const { student } = await teacher.post('/students', {
    studentNumber: number, displayName: '规则测试', password: 'pass1', bookIds:[books[0]],
  })
  const unitId = books[0] + '-u1'
  await teacher.post('/assignments', {unitId, studentIds:[student.id]})
  await desk.goto('/teacher')
  const rules = desk.getByRole('button',{name:'推荐规则'})
  const enable = desk.getByRole('checkbox',{name:'新单元先点读预习'})
  const save = desk.getByRole('button',{name:'保存规则'})
  await rules.click()
  await expect(enable).toBeChecked()
  await enable.uncheck()
  await save.click()
  await expect(save).toHaveCount(0)
  try {
    await studentLogin(page, number, 'pass1')
    await expect(page.locator('.garden-action')).toHaveAttribute('href', '/unit/'+unitId)
    await expect(page.locator('.assignment-card')).toHaveAttribute('href', '/unit/'+unitId)
    expect((await (await page.request.get('/api/v1/me/home')).json()).previewFirst).toBe(false)
    await expect(page.getByRole('link',{name:'点读预习',exact:true}).first()).toBeVisible()
    await desk.reload()
    await rules.click()
    await expect(enable).not.toBeChecked()
  } finally {
    if (!await enable.isVisible()) await rules.click()
    await enable.check()
    await save.click()
    await expect(save).toHaveCount(0)
    await desk.close()
  }
  // A student already on the home screen should see the updated default.
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const path = '/books/'+books[0]+'/preview?unit='+unitId
  await expect(page.locator('.garden-action')).toHaveAttribute('href',path)
  await expect(page.locator('.assignment-card')).toHaveAttribute('href',path)
  await expect(page.locator('.unit-card').first()).toHaveAttribute('href',path)
})
