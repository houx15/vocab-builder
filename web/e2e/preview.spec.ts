import { expect, test, type Page } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, teacherApi } from './helpers'
import type { StudentHome } from '../src/lib/session'

const books = ['pep-test-g3a', 'pep-test-g4a', 'pep-test-g5a', 'pep-test-g6a']
const content = (book: string) => `/content/pep-test/preview/${book}/index.json`
const media = { timeout: process.env.E2E_REMOTE ? 60_000 : 10_000 }

test.setTimeout(process.env.E2E_REMOTE ? 480_000 : 150_000)
test.skip(!process.env.E2E_PREVIEW, 'requires published or locally staged textbook preview assets')
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', permissions: [] })
test.beforeAll(async () => { await startApi(); await ensureTeacher() })
test.afterAll(stopApi)
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(media.timeout)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined })
    // Keep the real media, audio-ended event and save requests.
    document.addEventListener('play', event => {
      if (event.target instanceof HTMLAudioElement) event.target.playbackRate = 12
    }, true)
  })
})

async function unlock(page: Page) {
  await page.locator('[data-sprout-option="sprout2"]').click()
  await page.getByRole('button', { name: /种下/ }).click()
}

async function studentLogin(page: Page, number: string, password: string) {
  await page.goto('/login')
  await page.locator('input[autocomplete=username]').fill(number)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await unlock(page)
  await page.waitForURL('**/home')
}

async function heard(page: Page, previous = '') {
  await page.waitForFunction((previous) => {
    const player = document.querySelector('main.preview-reader audio')
    return player instanceof HTMLAudioElement && !player.error && player.src !== previous && player.currentTime > 0
  }, previous, media)
  return page.locator('main.preview-reader audio').evaluate((audio: HTMLAudioElement) => audio.src)
}

async function swipeLeft(page: Page) {
  const area = await page.getByRole('region', { name: '教材原页' }).boundingBox()
  if (!area) throw new Error('Missing textbook page')
  const y = area.y + area.height * 0.4
  await page.mouse.move(area.x + area.width * 0.8, y)
  await page.mouse.down()
  await page.mouse.move(area.x + area.width * 0.2, y, { steps: 6 })
  await page.mouse.up()
}

test('landscape starts with a cover and turns two pages at a time until zoomed', async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const teacher = await teacherApi(request)
  const studentNumber = `e2e-spread-${info.project.name}-${Date.now() % 100000}`
  await teacher.post('/students', { studentNumber, displayName: '横屏点读', password: 'pass1', bookIds: [books[0]] })
  await studentLogin(page, studentNumber, 'pass1')
  await page.goto('/preview')
  const scan = page.getByRole('region', { name: '教材原页' })
  const sheets = scan.locator('.preview-page[data-page]')
  const next = page.getByRole('button', { name: '下一页' })
  const previous = page.getByRole('button', { name: '上一页' })
  const visiblePages = async (...numbers: number[]) => {
    await expect.poll(() => sheets.evaluateAll(pages => pages.map(p => Number(p.dataset.page))), media).toEqual(numbers)
    for (const sheet of await sheets.all()) {
      await expect(sheet).toBeInViewport()
      await sheet.locator('img').evaluate((img: HTMLImageElement) => img.decode(), undefined, media)
    }
    if (numbers.length === 2) {
      const [left, right] = await sheets.evaluateAll(pages => pages.map(p => p.getBoundingClientRect().toJSON()))
      expect(left.right).toBeLessThanOrEqual(right.left + 1)
      expect(Math.abs(left.top - right.top)).toBeLessThan(2)
      await expect(scan.locator('[inert]')).toHaveCount(0)
    }
  }
  await visiblePages(1)
  await expect(previous).toBeDisabled()
  await next.click()
  await visiblePages(2, 3)
  await next.click()
  await visiblePages(4, 5)
  await swipeLeft(page)
  await visiblePages(6, 7)
  await previous.click()
  await visiblePages(4, 5)
  // Back from 6 focuses 5, the right-hand page. Zoom should keep that focus.
  await expect(scan).toHaveAttribute('data-page', '5')
  await page.getByRole('button', { name: '放大' }).click()
  await visiblePages(5)
  await next.click()
  await visiblePages(6)
  await page.getByRole('button', { name: '整页' }).click()
  await visiblePages(6, 7)
  await page.setViewportSize({ width: 768, height: 1024 })
  await visiblePages(6)
})

test('open every granted primary book, turn pages and listen to whole bubbles', async ({ page, request, browser, baseURL }, info) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  const teacher = await teacherApi(request)
  const number = `e2e-preview-${info.project.name}-${Date.now() % 100000}`
  await teacher.post('/students', { studentNumber: number, displayName: '点读测试', password: 'pass1', bookIds: books })
  await studentLogin(page, number, 'pass1')
  await page.goto('/preview')
  const menu = page.getByRole('button', { name: '目录', exact: true })
  const directory = page.getByRole('navigation', { name: '目录', exact: true })
  const scan = page.getByRole('region', { name: '教材原页' })
  const sentenceCard = page.getByRole('region', { name: '句子解析' })
  const back = page.getByRole('button', { name: '上一页' })
  await expect(page.locator('main.preview-reader')).toHaveAttribute('data-mode', 'book', media)
  await expect(scan).toHaveAttribute('data-index', '0')
  await expect(back).toBeDisabled()
  await swipeLeft(page)
  await expect(scan).toHaveAttribute('data-index', '1')
  await back.click()
  await expect(scan).toHaveAttribute('data-index', '0')
  await page.getByRole('button', { name: '放大' }).click()
  await expect(scan).toHaveAttribute('data-large', 'true')
  await page.getByRole('button', { name: '整页' }).click()
  await expect(scan).toHaveAttribute('data-large', 'false')

  for (const book of books) {
    await menu.click(media)
    const picker = page.getByRole('navigation', { name: '选择教材' })
    await picker.locator(`a[href="/books/${book}/preview"]`).click()
    await expect(page).toHaveURL(`/books/${book}/preview`)
    // The URL may change while React still shows the previous edition's directory.
    await expect(scan.getByRole('img')).toHaveAttribute('src', new RegExp('/' + book + '/assets/'), media)
    if (!await directory.isVisible()) await menu.click()
    await expect(directory.getByRole('button')).toHaveCount(7)
    await expect(directory.locator('select, a')).toHaveCount(0)
    // New grade-six readers use a distinct id from the four-word pilot unit.
    await directory.getByTestId(book === books[3] ? /^unit-(?:landmarks|u1)$/ : 'unit-u1').click()
    await expect(directory).toBeHidden()
    await scan.getByRole('img').evaluate((img: HTMLImageElement) => img.decode(), undefined, media)
    const sentence = scan.getByRole('button', { name: /^原页朗读 / }).first()
    const label = (await sentence.getAttribute('aria-label'))!.slice('原页朗读 '.length)
    await sentence.press('Enter')
    await expect(sentenceCard.locator('.preview-sentence')).toHaveText(label)
    await heard(page)
    await expect(scan.locator('[data-word-id]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(sentenceCard).toHaveCount(0)
  }

  const restricted = await browser.newContext({ baseURL })
  try {
    expect((await restricted.request.get(content(books[1]))).status()).toBe(401)
    await teacher.post('/students', { studentNumber: number + 'r', displayName: '权限测试', password: 'pass1', bookIds: [books[0]] })
    const login = await restricted.request.post('/api/v1/auth/student/login', {
      data: { studentNumber: number + 'r', password: 'pass1' },
    })
    expect(login.ok()).toBeTruthy()
    expect((await restricted.request.get(content(books[1]))).status()).toBe(403)
    expect((await restricted.request.get(content(books[0]), { maxRedirects: 0 })).status()).toBe(process.env.E2E_REMOTE && process.env.E2E_REMOTE !== 'local' ? 302 : 200)
    const child = await restricted.newPage()
    await child.goto(`/books/${books[1]}/preview`)
    await unlock(child)
    await expect(child.getByRole('alert')).toContainText('尚未开通')
  } finally {
    await restricted.close()
  }
})

test('an assigned reading resumes at its first unfinished sentence and leaves vocabulary untouched', async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1024, height: 768 })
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
  const task = await teacher.post('/tasks', {
    requestId: crypto.randomUUID(), studentIds, units: [{ unitId, modules: ['read'] }],
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  })
  const state = async () => {
    const home: StudentHome = await (await page.request.get('/api/v1/me/home')).json()
    return home.units.find(u => u.unitId === unitId)!
  }
  await studentLogin(page, number + 'a', 'pass1')
  const intro = page.locator(`[data-task-id="${task.id}"] button`, { hasText: '点读' })
  const before = await state()
  const url = '**' + content(books[0])
  await page.route(url, route => route.fulfill({ status: 503 }))
  await intro.click()
  await expect(page.getByRole('alert').getByRole('link', { name: '返回' })).toHaveAttribute('href', '/home')
  await page.unroute(url)
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('main.preview-reader')).toHaveAttribute('data-mode', 'task', media)
  const scan = page.getByRole('region', { name: '教材原页' })
  const next = page.getByRole('button', { name: '下一页' })
  const read = page.getByTestId('read-current')
  const count = page.getByLabel('单元点读进度')
  const total = Number((await count.innerText()).split('/')[1])
  expect(total).toBeGreaterThan(1)
  await expect(next).toBeEnabled()
  await expect(scan.locator('[inert]')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(scan).not.toHaveAttribute('data-index', '0')
  await page.locator('.preview-pages button').last().click()
  await expect(next).toHaveText('末页')
  await expect(page.locator('.preview-learn')).toHaveCount(0)
  await page.getByRole('button', { name: '去首个未听页' }).click()
  await expect(scan).toHaveAttribute('data-index', '0')
  const first = await scan.locator('[data-current=true]').getAttribute('data-sentence-id')
  const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/' + unitId + '/progress'), media)
  await read.click()
  await heard(page)
  expect((await (await saving).json()).position.reading.read).toEqual([0, 1, 2])
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('vb.reading.')) localStorage.removeItem(key)
  })
  await page.reload()
  await expect(count).toHaveText('已听 1/' + total, media)
  await expect(scan.locator('[data-current=true]')).not.toHaveAttribute('data-sentence-id', first!)
  for (let done = 1; done < total; done++) {
    await page.locator('.preview-pages [data-unheard=true]').first().click()
    await read.click()
    await expect(count).toHaveText('已听 ' + (done + 1) + '/' + total)
    await page.keyboard.press('Escape')
  }
  await expect(page.locator('.preview-pages [data-unheard=true]')).toHaveCount(0)
  await page.locator('.preview-learn').click(media)
  await expect(page).toHaveURL('/home')
  const board = await (await page.request.get('/api/v1/me/tasks')).json()
  const item = board.tasks.find((t: { id: string }) => t.id === task.id).recipients[0].items[0]
  expect(item.position.reading).toMatchObject({ total: 75, read: Array.from({ length: 75 }, (_, i) => i) })
  expect(item.completedAt).toBeTruthy()
  const after = await state()
  expect(after.status).not.toBe('completed')
  expect(after.wordCounts).toEqual(before.wordCounts)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL('/login')
  await studentLogin(page, number + 'b', 'pass1')
  await intro.click()
  await expect(count).toHaveText('已听 0/' + total, media)
})

test('a words-only task leaves self-study reading free, with one-step returns', async ({ page, request }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const teacher = await teacherApi(request)
  const number = 'rules-' + info.project.name + '-' + (Date.now() % 100000)
  const { student } = await teacher.post('/students', {
    studentNumber: number, displayName: '规则测试', password: 'pass1', bookIds: [books[0]],
  })
  const unitId = books[0] + '-u1'
  await teacher.post('/tasks', {
    requestId: crypto.randomUUID(), studentIds: [student.id], units: [{ unitId, modules: ['learn'] }],
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  })
  await studentLogin(page, number, 'pass1')
  await expect(page.locator('[data-task-id] .task-board strong')).toHaveText('单词')
  await page.goto('/books')
  await page.locator(`[data-unit-id="${unitId}"]`).click()
  const hub = page.url()
  await page.locator('.unit-hub-mod-card', { hasText: '点读' }).click()
  const scan = page.locator('.preview-scan')
  await expect(scan).toHaveAttribute('data-index', '0')
  await swipeLeft(page)
  await expect(scan).toHaveAttribute('data-index', '1')
  await page.keyboard.press('ArrowLeft')
  await expect(scan).toHaveAttribute('data-index', '0')
  await page.getByRole('button', { name: '下一页' }).click()
  await page.reload()
  await expect(scan).toHaveAttribute('data-index', '1')
  const back = page.getByRole('link', { name: '返回', exact: true })
  await back.click()
  await expect(page).toHaveURL(hub)
  await page.goBack()
  await expect(page).toHaveURL('/books')
  await page.goto(`/books/${books[0]}/preview?unit=${unitId}`)
  await back.click()
  await expect(page).toHaveURL(hub)
})

test('Hi and name play the same whole bubble, then the word is available below', async ({ page, request }) => {
  const teacher = await teacherApi(request)
  const number = 'bubble-' + Date.now().toString(36)
  const { student } = await teacher.post('/students', { studentNumber: number, displayName: '整框跟读', password: 'pass1', bookIds: [books[0]] })
  const unitId = books[0] + '-u1'
  expect(student.id).toBeTruthy()
  await page.setViewportSize({ width: 1024, height: 768 })
  await studentLogin(page, number, 'pass1')
  const scan = page.locator('.preview-scan')
  const card = page.getByRole('region', { name: '句子解析' })
  const confirm = page.getByRole('button', { name: '我已跟读' })
  const count = page.getByLabel('单元点读进度')
  const words = page.getByRole('group', { name: '重点单词' })
  const name = words.getByRole('button', { name: '听单词 name', exact: true })
  const save = () => page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(unitId + '/progress'))
  const indexURL = content(books[0])
  const { manifest } = await (await page.request.get(indexURL)).json()
  const edition = await (await page.request.get(indexURL.replace('index.json', manifest))).json()
  const lines = edition.units.find((u: { id: string }) => u.id === 'u1').sections.flatMap((section: { sentences: unknown[] }) => section.sentences)
  const turn = lines[2].turn
  expect(turn.count).toBe(2)
  const check = async () => {
    await expect(scan.locator('[data-word-id]')).toHaveCount(0)
    await expect(scan.getByRole('button', { name: '原页朗读 ' + lines[2].text, exact: true })).toHaveCount(0)
    const pageImage = scan.locator('.preview-page[data-page="9"] img')
    await pageImage.evaluate((img: HTMLImageElement) => img.decode(), undefined, media)
    const rect = (await pageImage.boundingBox())!
    const tap = async (x: number, y: number) => {
      await page.mouse.click(rect.x + rect.width * x, rect.y + rect.height * y)
      await expect(card.locator('.preview-sentence')).toHaveText(turn.text)
      await expect(card).toContainText(lines[2].zh + lines[3].zh)
      await expect(name).toBeVisible(media)
      await expect(page.locator('main.preview-reader audio')).toHaveJSProperty('ended', true)
      return heard(page)
    }
    const clip = await tap(.747, .236) // Hi!
    if (process.env.E2E_BUBBLE_SCREENSHOT && await count.isVisible()) {
      await page.screenshot({ path: process.env.E2E_BUBBLE_SCREENSHOT })
    }
    await page.mouse.click(rect.x + rect.width * .38, rect.y + rect.height * .075)
    await expect(card).toHaveCount(0)
    expect(await tap(.85, .236)).toEqual(clip) // name
    expect(await tap(.80, .263)).toEqual(clip) // second printed line
    await name.click()
    await heard(page, clip)
    const start = page.getByRole('button', { name: '跟读', exact: true })
    if (await start.isVisible()) await start.click()
    await expect(confirm).toBeVisible()
    await expect(card.locator('.preview-sentence')).toHaveText(turn.text)
  }
  await page.goto(`/books/${books[0]}/preview?unit=${unitId}`)
  await expect(count).toHaveText('已听 0/56', media)
  const saving = save()
  await check()
  await confirm.click()
  expect((await (await saving).json()).position.reading.read).toEqual([2, 3])
  await expect(count).toHaveText('已听 1/56 · 已标记 1')
  await page.getByRole('link', { name: '返回', exact: true }).click()
  await page.goto('/preview')
  await page.getByRole('button', { name: '目录', exact: true }).click(media)
  await page.getByTestId('unit-u1').click()
  await check()
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
})
