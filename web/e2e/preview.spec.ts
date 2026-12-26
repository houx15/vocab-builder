import { expect, test, type Page } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, studentLogin, teacherApi, unlock } from './helpers'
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
  await page.getByRole('link', { name: '点读预习', exact: true }).click()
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
  await page.getByRole('link', { name: '点读预习', exact: true }).click()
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
  await teacher.post('/assignments', { unitId, studentIds })
  const state = async () => {
    const home: StudentHome = await (await page.request.get('/api/v1/me/home')).json()
    return home.units.find(u => u.unitId === unitId)!
  }
  await studentLogin(page, number + 'a', 'pass1')
  const intro = page.getByRole('link', { name: '开始点读', exact: true })
  const task = `/books/${books[0]}/preview?unit=${unitId}`
  await expect(intro).toHaveAttribute('href', task, media)
  const before = await state()
  expect(before.wordCounts).toBeDefined()
  const url = '**' + content(books[0])
  await page.route(url, route => route.fulfill({ status: 503 }))
  await intro.click()
  await expect(page.getByRole('alert').getByRole('link', { name: '回到学习首页' })).toHaveAttribute('href', '/home')
  await page.unroute(url)
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('main.preview-reader')).toHaveAttribute('data-mode', 'task', media)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Unit 2 Different families')
  const scan = page.getByRole('region', { name: '教材原页' })
  const next = page.getByRole('button', { name: '下一页' })
  const read = page.getByTestId('read-current')
  const count = page.getByLabel('单元跟读进度')
  const confirm = page.getByRole('button', { name: '我已跟读' })
  const exit = page.getByRole('link', { name: '回到学习首页' })
  const total = Number((await count.innerText()).split('/')[1])
  expect(total).toBeGreaterThan(1)
  await expect(page.getByRole('button', { name: '目录' })).toHaveCount(0)
  await expect(exit).toHaveCount(0)
  await expect(next).toBeDisabled()
  await page.keyboard.press('ArrowRight')
  await swipeLeft(page)
  await expect(scan).toHaveAttribute('data-index', '0')
  const first = await scan.locator('[data-current=true]').getAttribute('data-sentence-id')
  await read.click()
  await heard(page)
  await expect(confirm).toBeVisible(media)
  await expect(page.locator('main.preview-reader audio')).toHaveJSProperty('ended', true)
  await expect(next).toBeDisabled()
  await expect(count).toHaveText('0 / ' + total)
  const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/' + unitId + '/progress'), media)
  await confirm.click()
  const result = await saving
  expect((await result.json()).position.reading.read).toEqual([0, 1, 2])
  // Load without this device's reading copy to prove the server can resume the task.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('vb.reading.')) localStorage.removeItem(key)
  })
  await page.goto('/home')
  await unlock(page)
  const resume = page.getByRole('link', { name: '继续点读', exact: true })
  await expect(resume).toHaveAttribute('href', task, media)
  await resume.click()
  await expect(count).toHaveText('1 / ' + total, media)
  await expect(scan.locator('[data-current=true]')).not.toHaveAttribute('data-sentence-id', first!)
  const sheets = scan.locator('.preview-page[data-page]')
  let crossed = false
  for (let done = 1; done < total; done++) {
    if (await next.isEnabled()) await next.click()
    await expect(next).toBeDisabled()
    const pair = await sheets.evaluateAll(pages => pages.map(p => p.dataset.page!))
    const leftActive = pair.length === 2 && pair[0] === await scan.getAttribute('data-page')
    if (leftActive) {
      expect(Number(pair[1])).toBe(Number(pair[0]) + 1)
      await expect(sheets.nth(1)).toHaveJSProperty('inert', true)
    }
    await read.click()
    await expect(confirm).toBeVisible(media)
    await confirm.click()
    await expect(count).toHaveText((done + 1) + ' / ' + total)
    if (leftActive && !await sheets.first().locator('[data-sentence-id][data-done=false]').count()) {
      // Completing the left page unlocks the right side in place, not a new spread.
      await expect(scan).toHaveAttribute('data-page', pair[1])
      await expect(sheets.nth(1)).toHaveJSProperty('inert', false)
      await expect(sheets.nth(1).locator('[data-current=true]')).toHaveCount(1)
      await expect(next).toBeDisabled()
      crossed = true
    }
  }
  expect(crossed).toBeTruthy()
  await exit.click(media)
  await expect(page).toHaveURL('/home')
  await expect(page.locator('.garden-action')).toHaveAttribute('href', '/unit/' + unitId, media)
  const after = await state()
  expect(after.position?.reading).toMatchObject({ total: 75, read: Array.from({ length: 75 }, (_, i) => i) })
  expect(after.status).not.toBe('completed')
  expect(after.wordCounts).toEqual(before.wordCounts)

  await page.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL('/login')
  await studentLogin(page, number + 'b', 'pass1')
  await expect(intro).toHaveAttribute('href', task, media)
  await intro.click()
  await expect(count).toHaveText('0 / ' + total, media)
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

test('Hi and name play the same whole bubble, then the word is available below', async ({ page, request }) => {
  const teacher = await teacherApi(request)
  const number = 'bubble-' + Date.now().toString(36)
  const { student } = await teacher.post('/students', { studentNumber: number, displayName: '整框跟读', password: 'pass1', bookIds: [books[0]] })
  const unitId = books[0] + '-u1'
  await teacher.post('/assignments', { unitId, studentIds: [student.id] })
  await page.setViewportSize({ width: 1024, height: 768 })
  await studentLogin(page, number, 'pass1')
  const scan = page.locator('.preview-scan')
  const card = page.getByRole('region', { name: '句子解析' })
  const confirm = page.getByRole('button', { name: '我已跟读' })
  const count = page.getByLabel('单元跟读进度')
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
    await expect(confirm).toBeVisible()
    await expect(card.locator('.preview-sentence')).toHaveText(turn.text)
  }
  await page.getByRole('link', { name: '开始点读', exact: true }).click(media)
  await expect(count).toHaveText('0 / 56', media)
  await check()
  await expect(count).toHaveText('0 / 56')
  const saving = save()
  await confirm.click()
  expect((await (await saving).json()).position.reading.read).toEqual([2, 3])
  await expect(count).toHaveText('1 / 56')
  await page.getByRole('link', { name: '稍后继续' }).click()
  await page.getByRole('link', { name: '点读预习', exact: true }).click()
  await page.getByRole('button', { name: '目录', exact: true }).click(media)
  await page.getByTestId('unit-u1').click()
  await check()
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
})
