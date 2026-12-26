import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { studentLogin, teacherApi, unlock } from './helpers'
import { readingTurns } from '../src/preview/readingTurns'
import type { Preview } from '../src/preview/content'

const dir = process.env.E2E_PREVIEW_ROOT
const books = ['g7a', 'g3a', 'g4a', 'g5a', 'g6a', 'g7b', 'g8a', 'g8b', 'g9a', 'g9b'].map(id => 'pep-test-' + id)
test.skip(!dir || process.env.E2E_READING_RELEASE !== '1', 'opt-in ten-book publication test')
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', permissions: [], viewport: { width: 1024, height: 768 } })

test('resume a reading, finish it, check all published editions and play different characters', async ({ page, request }) => {
  test.setTimeout(15 * 60_000)
  page.setDefaultTimeout(45_000)
  const teacher = await teacherApi(request)
  const studentNumber = 'e2erelease-' + Date.now().toString(36)
  const password = randomBytes(8).toString('hex')
  const { student } = await teacher.post('/students', { studentNumber, password, displayName: '教材验收', bookIds: books })
  const unitId = 'pep-test-g7a-s2'
  await teacher.post('/assignments', { unitId, studentIds: [student.id] })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined })
    document.addEventListener('play', e => {
      if (e.target instanceof HTMLAudioElement) e.target.playbackRate = 10
    }, true)
  })
  const release = (book: string) => {
    const prefix = 'pep-test/preview/' + book + '/'
    const local = resolve(dir!, prefix)
    const manifest = JSON.parse(readFileSync(resolve(local, 'index.json'), 'utf8')).manifest as string
    return { prefix, manifest, json: readFileSync(resolve(local, manifest)) }
  }
  const noScroll = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1)
  }
  await studentLogin(page, studentNumber, password)
  const open = page.getByRole('link', { name: '开始点读', exact: true })
  await expect(open).toHaveAttribute('href', '/books/pep-test-g7a/preview?unit=' + unitId, { timeout: 30000 })
  await noScroll()
  await open.click()
  const readOne = async () => {
    await page.getByTestId('read-current').click()
    await page.getByRole('button', { name: '我已跟读' }).click()
  }
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(unitId + '/progress'))
  await readOne()
  expect((await (await saved).json()).position.reading.read).toHaveLength(1)
  console.log('saved first reading')
  if (process.env.E2E_WAIT_FOR_RELEASE === '1') {
    const { prefix, manifest } = release(books[0])
    const frontEnd = readFileSync(resolve('dist/index.html'))
    // The new book index can be published before the static web release is active.
    await expect.poll(async () => {
      const index = await page.request.get('/content/' + prefix + 'index.json')
      if ((await index.json()).manifest !== manifest) return false
      return (await (await page.request.get('/')).body()).equals(frontEnd)
    }, { timeout: 540_000, intervals: [10000] }).toBe(true)
  }
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await unlock(page)
  const count = page.getByLabel('单元跟读进度')
  const unit = (JSON.parse(release(books[0]).json.toString()) as Preview).units.find(u => u.id === 's2')!
  const total = unit.sections.flatMap(t => readingTurns(t.sentences)).length
  await expect(count).toHaveText('1 / ' + total, { timeout: 45000 })
  await noScroll()
  const next = page.getByRole('button', { name: '下一页' })
  for (let i = 1; i < total; i++) {
    if (await next.isEnabled()) await next.click()
    await readOne()
    await expect(count).toHaveText((i + 1) + ' / ' + total)
  }
  await page.getByRole('link', { name: '回到学习首页' }).click()
  await expect.soft(page.getByText(/点读已完成/).first()).toBeVisible({ timeout: 15000 })
  await noScroll()
  console.log('resumed from server and completed', total, 'turns')
  const menu = page.getByRole('button', { name: '目录', exact: true })
  for (const book of books) {
    const { prefix, manifest, json } = release(book)
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/' + manifest) && r.status() === 200)
    if (book === books[0]) {
      await page.getByRole('link', { name: '点读预习', exact: true }).click()
    } else {
      await menu.click()
      await page.locator('a[href="/books/' + book + '/preview"]').click()
    }
    expect((await (await response).body()).equals(json), book + ' published JSON').toBeTruthy()
    const reader: Preview = JSON.parse(json.toString())
    const unit = reader.units[0]
    await menu.click()
    await page.getByTestId('unit-' + unit.id).click()
    const dialogue = unit.sections.find(t => new Set(t.sentences.map(s => s.speaker).filter(Boolean)).size >= 2)
    if (!dialogue) throw new Error('Missing dialogue in ' + book)
    const lines = readingTurns(dialogue.sentences).filter(s => s.speaker)
    const pair = [...new Map(lines.map(s => [s.speaker, s])).values()].slice(0, 2)
    expect(pair[0].audio).not.toBe(pair[1].audio)
    for (const line of pair) {
      const sound = page.locator('[data-sentence-id="' + line.id + '"]').first()
      if (!(await sound.count())) {
        // Some grades print the listening transcripts in the back of the book.
        const clip = await page.request.get('/content/' + prefix + line.audio)
        expect(clip.ok()).toBe(true)
        const data = await clip.body()
        expect(data.equals(readFileSync(resolve(dir!, prefix, line.audio)))).toBeTruthy()
        continue
      }
      await sound.press('Enter')
      await page.waitForFunction(file => {
        const audio = document.querySelector('main.preview-reader audio')
        return audio instanceof HTMLAudioElement && audio.currentTime > 0 && !audio.error && new URL(audio.src).pathname.endsWith(file)
      }, prefix + line.audio)
      await page.keyboard.press('Escape')
    }
    await noScroll()
    console.log('published', book, manifest, pair.map(s => s.speaker).join(','))
  }
})
