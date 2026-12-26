import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { studentLogin, teacherApi, unlock } from './helpers'
import type { Preview, PreviewUnit } from '../src/preview/content'
import { readingTurns, turnWords, type ReadingTurn } from '../src/preview/readingTurns'
import type { StudentHome } from '../src/lib/session'

const volume = process.env.JUNIOR_BOOK ?? ''
const book = 'pep-test-' + volume
const firstUnit = process.env.READER_FIRST_UNIT || (volume === 'g7a' ? 's1' : volume === 'g6a' ? 'landmarks' : 'u1')
const path = 'pep-test/preview/' + book + '/'
const media = { timeout: 60_000 }
test.skip(!/^g(?:[3-6]a|[7-9][ab])$/.test(volume), 'opt-in student reader walkthrough')
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', permissions: [] })

async function wordProgress(page: Page) {
  const result = await page.request.get('/api/v1/me/home')
  expect(result.ok()).toBeTruthy()
  const home: StudentHome = await result.json()
  // Reading records elapsed time and uses position.reading. No vocabulary activity
  // should be marked complete and the word practice cursor must stay untouched.
  const units = home.units.map(({ unitId, unitTitle, status, position, wordCounts }) => {
    expect(wordCounts).toBeDefined()
    const cursor = { ...position }
    delete cursor.reading
    return { unitId, unitTitle, complete: status === 'completed', cursor, wordCounts }
  })
  expect(units.length).toBeGreaterThan(0)
  return units
}

async function played(page: Page, file: string) {
  await page.waitForFunction((file) => {
    const a = document.querySelector('main.preview-reader audio')
    return a instanceof HTMLAudioElement && !a.error && a.currentTime > 0 && new URL(a.src).pathname.endsWith('/' + file)
  }, file, media)
}

async function checkSentence(page: Page, sentence: ReadingTurn) {
  const card = page.getByRole('region', { name: '句子解析' })
  await expect(card.locator('.preview-sentence')).toHaveText(sentence.text)
  await expect(card).toContainText(sentence.zh)
  await played(page, sentence.audio)
}

async function browse(page: Page, reader: Preview) {
  const scan = page.getByRole('region', { name: '教材原页' })
  const menu = page.getByRole('button', { name: '目录', exact: true })
  const directory = page.getByRole('navigation', { name: '目录', exact: true })
  await expect(page.locator('main.preview-reader')).toHaveAttribute('data-mode', 'book', media)
  await expect(page.getByRole('button', { name: '上一页' })).toBeDisabled()
  const numbers = Object.keys(reader.pages).map(Number).sort((a, b) => a - b)
  const entries = reader.units.flatMap(unit => unit.sections.flatMap(section =>
    readingTurns(section.sentences).map(sentence => ({ unit, sentence }))))
  const sampled = new Set<string>()
  const cards = new Set<string>()
  // A single printed page can have overlapping buttons from two units. Compare the entire
  // ordered list, including each line box, then use keyboard activation for covered buttons.
  for (const [index, number] of numbers.entries()) {
    if (index) await page.keyboard.press('ArrowRight')
    await expect(scan).toHaveAttribute('data-page', String(number))
    await expect(scan.locator('.preview-page[data-page]')).toHaveCount(1)
    const image = scan.locator('img')
    await expect(image).toHaveAttribute('src', '/content/' + path + reader.pages[number].image)
    await image.evaluate((img: HTMLImageElement) => img.decode(), undefined, media)
    const onPage = entries.filter(({ sentence }) => sentence.pdfPage === number)
    const expected = onPage.flatMap(({ sentence }) =>
      sentence.boxes.map(() => [sentence.id, '原页朗读 ' + sentence.text]))
    await expect(scan.locator('[data-word-id]')).toHaveCount(0)
    const labels = await scan.locator('button').evaluateAll(buttons =>
      buttons.map(b => [b.dataset.sentenceId ?? b.dataset.wordId, b.getAttribute('aria-label')]))
    expect(labels, volume + ' page ' + number).toEqual(expected)
    for (const { unit, sentence } of onPage) {
      if (!sampled.has(unit.id)) {
        await scan.locator('[data-sentence-id="' + sentence.id + '"]').first().press('Enter')
        await checkSentence(page, sentence)
        await page.keyboard.press('Escape')
        sampled.add(unit.id)
      }
      if (cards.has(unit.id)) continue
      const [word] = turnWords(unit, sentence)
      if (!word) continue
      await scan.locator('[data-sentence-id="' + sentence.id + '"]').first().press('Enter')
      await checkSentence(page, sentence)
      const chip = page.locator('.preview-card [data-word-id="' + word.id + '"]')
      await expect(chip).toContainText(word.zh, media)
      await chip.click()
      await played(page, word.audio)
      await expect(page.locator('.preview-sentence')).toHaveText(sentence.text)
      await page.keyboard.press('Escape')
      cards.add(unit.id)
      await expect(scan).toHaveAttribute('data-page', String(number))
    }
  }
  await expect(page.getByRole('button', { name: '下一页' })).toBeDisabled()
  for (const unit of reader.units) {
    expect(sampled.has(unit.id)).toBeTruthy()
    if (unit.words.length) expect(cards.has(unit.id)).toBeTruthy()
    await menu.click()
    await expect(directory.getByRole('button')).toHaveText(reader.units.map(u => u.title))
    await expect(directory.locator('select, a')).toHaveCount(0)
    await directory.getByTestId('unit-' + unit.id).click()
    const passages = unit.sections.flatMap(section => section.sentences)
    await expect(scan).toHaveAttribute('data-page', String(Math.min(...passages.map(s => s.pdfPage))))
    await expect(directory).toBeHidden()
    console.log('read', volume, unit.id, unit.words.length, unit.sections.length, passages.length)
  }
}

async function completeTask(page: Page, unit: PreviewUnit) {
  const scan = page.getByRole('region', { name: '教材原页' })
  const sheets = scan.locator('.preview-page[data-page]')
  const next = page.getByRole('button', { name: '下一页' })
  const count = page.getByLabel('单元跟读进度')
  const exit = page.getByRole('link', { name: '回到学习首页' })
  const glossary = new Set(unit.words.filter(w => w.glossaryOnlyExample).map(w => w.exampleSentenceId))
  const sentences = unit.sections.filter(section => !section.title.startsWith('单元词汇表'))
    .flatMap(section => readingTurns(section.sentences)).filter(s => !glossary.has(s.id)).sort((a, b) => a.pdfPage - b.pdfPage)
  const total = new Set(sentences.map(s => s.id)).size
  const pages = [...new Set(sentences.map(s => s.pdfPage))]
  const spreads: number[][] = []
  for (const number of pages) {
    const last = spreads.at(-1)
    if (last?.length === 1 && last[0] + 1 === number) last.push(number)
    else spreads.push([number])
  }
  await expect(page.locator('main.preview-reader')).toHaveAttribute('data-mode', 'task', media)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(unit.title)
  await expect(page.getByRole('button', { name: '目录' })).toHaveCount(0)
  await expect(exit).toHaveCount(0)
  await expect(count).toHaveText('0 / ' + total)
  await expect(next).toBeDisabled()
  await page.keyboard.press('ArrowRight')
  await expect(scan).toHaveAttribute('data-page', String(sentences[0].pdfPage))
  let completed = 0
  const seen = new Set<string>()
  for (const [i, sentence] of sentences.entries()) {
    if (seen.has(sentence.id)) continue
    seen.add(sentence.id)
    const spread = spreads.find(pair => pair.includes(sentence.pdfPage))!
    if (sentences[i - 1]?.pdfPage !== sentence.pdfPage) {
      if (i && spread[0] === sentence.pdfPage) {
        await expect(next).toBeEnabled()
        await next.click()
      }
      await expect.poll(() => sheets.evaluateAll(items => items.map(p => Number(p.dataset.page)))).toEqual(spread)
      if (spread.length === 2) {
        await expect(sheets.nth(1)).toHaveJSProperty('inert', spread[0] === sentence.pdfPage)
      }
    }
    await expect(scan).toHaveAttribute('data-page', String(sentence.pdfPage))
    await expect(next).toBeDisabled()
    await expect(scan.locator('[data-current=true]')).toHaveAttribute('data-sentence-id', sentence.id)
    await page.getByTestId('read-current').click()
    await checkSentence(page, sentence)
    if (spread.length === 2) {
      await expect(page.locator('.preview-card')).toHaveAttribute('data-opposite', spread[0] === sentence.pdfPage ? 'right' : 'left')
    }
    const fallback = page.getByRole('button', { name: '我已跟读' })
    await expect(fallback).toBeVisible(media)
    await expect(count).toHaveText(completed + ' / ' + total)
    const firstSave = completed === 0 && unit.id === firstUnit
      ? page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/' + book + '-' + unit.id + '/progress'), media)
      : undefined
    await fallback.click()
    completed++
    await expect(count).toHaveText(completed + ' / ' + total)
    if (spread[0] === sentence.pdfPage && spread.length === 2 && sentences[i + 1]?.pdfPage === spread[1]) {
      await expect(scan).toHaveAttribute('data-page', String(spread[1]))
      await expect(sheets.nth(1)).toHaveJSProperty('inert', false)
      await expect(next).toBeDisabled()
    }
    if (firstSave) {
      const saved = await firstSave
      expect((await saved.json()).position.reading.read).toHaveLength(sentence.partIds.length)
      await page.getByRole('link', { name: '稍后继续' }).click()
      await expect(page).toHaveURL('/home')
      await page.getByRole('link', { name: '继续点读', exact: true }).click(media)
      await expect(count).toHaveText('1 / ' + total, media)
    }
  }
  await expect(exit).toBeVisible(media)
  await exit.click()
  await expect(page).toHaveURL('/home')
  console.log('read task', volume, unit.id, completed, 'sentences')
}

test('browse every page, check its hotspots and complete an assigned reading', async ({ page, request }) => {
  test.setTimeout((process.env.E2E_READ_ALL === '1' ? 60 : 15) * 60_000)
  page.setDefaultTimeout(media.timeout)
  await page.setViewportSize({ width: 1024, height: 768 })
  const teacher = await teacherApi(request)
  const password = randomBytes(8).toString('hex')
  const studentNumber = 'e2eread-' + volume + '-' + Date.now().toString(36)
  const { student } = await teacher.post('/students', { studentNumber, displayName: '点读验收', password, bookIds: [book] })
  const first = book + '-' + firstUnit
  await teacher.post('/assignments', { unitId: first, studentIds: [student.id] })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => {
    if (r.status() >= 400 && !r.url().includes('/auth/me')) errors.push(r.status() + ' ' + new URL(r.url()).pathname)
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined })
    document.addEventListener('play', event => {
      if (event.target instanceof HTMLAudioElement) event.target.playbackRate = 12
    }, true)
  })
  // Home checks the manifest before deciding whether this assignment has a matching reader.
  const [response] = await Promise.all([
    page.waitForResponse(r => /\/reader\.[a-f0-9]{12}\.json$/.test(new URL(r.url()).pathname) && r.status() === 200, media),
    studentLogin(page, studentNumber, password),
  ])
  const other = volume === 'g7a' ? 'g7b' : 'g7a'
  expect((await page.request.get('/content/pep-test/preview/pep-test-' + other + '/index.json', { maxRedirects: 0 })).status()).toBe(403)
  const before = await wordProgress(page)
  const reader: Preview = await response.json()
  if (process.env.E2E_PREVIEW_ROOT) {
    const local = resolve(process.env.E2E_PREVIEW_ROOT, path)
    const expected = JSON.parse(readFileSync(resolve(local, 'index.json'), 'utf8')).manifest
    expect(new URL(response.url()).pathname.split('/').at(-1)).toEqual(expected)
    expect(reader).toEqual(JSON.parse(readFileSync(resolve(local, expected), 'utf8')))
  }
  const matches = (unit: PreviewUnit) => before.some(u =>
    u.unitId === book + '-' + unit.id && u.unitTitle?.trim() === unit.title.trim())
  const selected = reader.units.find(unit => unit.id === firstUnit)
  const task = '/books/' + book + '/preview?unit=' + first
  const intro = page.getByRole('link', { name: '开始点读', exact: true })
  if (volume === 'g6a' && firstUnit === 'u1' && (!selected || !matches(selected))) {
    // Mismatched pilot and full-edition titles must not open each other.
    await expect(page.locator('.garden-action')).toHaveAttribute('href', '/unit/' + first, media)
    await expect(intro).toHaveCount(0)
    await page.goto(task)
    await unlock(page)
    await expect(page.getByRole('alert')).toContainText('暂无对应的点读内容', media)
  } else {
    if (!selected || !matches(selected)) throw new Error('No matching reader unit for ' + first)
    await expect(intro).toHaveAttribute('href', task, media)
    await intro.click()
    await completeTask(page, selected)
    await expect(page.locator('.garden-action')).toHaveAttribute('href', '/unit/' + first, media)
  }
  if (process.env.E2E_READ_ALL === '1') {
    for (const unit of reader.units.filter(u => u.id !== firstUnit && matches(u))) {
      await page.goto('/books/' + book + '/preview?unit=' + book + '-' + unit.id)
      await unlock(page)
      await completeTask(page, unit)
    }
  }
  expect(await wordProgress(page)).toEqual(before)
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto('/books/' + book + '/preview')
  await unlock(page)
  await browse(page, reader)
  expect(errors.slice(0, 6)).toEqual([])
})
