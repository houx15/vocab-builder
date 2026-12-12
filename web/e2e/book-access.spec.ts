import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { ensureTeacher, psql, ROOT, startApi, stopApi, studentLogin, teacherApi, TEACHER_PASS, TEACHER_USER } from './helpers'

/**
 * Book progress, the graduation test and the printable word list (decisions.md #75) on the
 * default one-book content (tb1, 三年级上册, 13 words). Book grants across several books are in
 * books.spec.ts (PEP content).
 */

const BOOK = 'tb1-g3a'
const UNIT = 'tb1-g3a-u1'

function packWords(): Array<{ id: string; text: string; zh: string }> {
  const dir = resolve(process.env.E2E_CONTENT ?? resolve(ROOT, 'content'), 'tb1', UNIT)
  const file = readdirSync(dir).find((f) => f.startsWith('pack.') && f.endsWith('.json'))!
  return JSON.parse(readFileSync(resolve(dir, file), 'utf8')).words
}

test.skip(!!process.env.E2E_CONTENT?.includes('pep-test'), 'runs on the default tb1 content')

test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(async () => {
  await stopApi()
})

async function teacherLogin(page: Page) {
  await page.goto('/teacher')
  await page.locator('input').first().fill(TEACHER_USER)
  await page.locator('input[type=password]').fill(TEACHER_PASS)
  await page.getByRole('button', { name: '登录' }).click()
  await expect(page.getByRole('heading', { name: '教师登录' })).toHaveCount(0)
}

test('progress bar, word list, graduation test (measurement only) and print', async ({ page, browser, request }, info) => {
  test.setTimeout(180_000)
  const teacher = await teacherApi(request)
  const num = `e2e-bt-${info.project.name}-${Date.now() % 100000}`
  const name = `测试生${info.project.name}`
  const created = await teacher.post('/students', { studentNumber: num, displayName: name, password: 'pass1', bookIds: [BOOK] })
  const sid = created.student.id as string
  expect(created.student.books.map((b: { bookId: string }) => b.bookId)).toEqual([BOOK])
  const words = packWords()

  // the student masters 3 words (S1 + unaided S5), straight through the API
  await studentLogin(page, num, 'pass1')
  const csrf = (await page.context().cookies()).find((c) => c.name === 'vb_csrf')!.value
  const now = new Date().toISOString()
  const atts = words.slice(0, 3).flatMap((w) => [
    { id: crypto.randomUUID(), wordId: w.id, unitId: UNIT, context: 'learn', activity: 'S1_view', correct: true, clientTs: now },
    { id: crypto.randomUUID(), wordId: w.id, unitId: UNIT, context: 'learn', activity: 'S5_spell', correct: true, hintsUsed: 0, clientTs: now },
  ])
  const up = await page.request.post('/api/v1/me/attempts:batch', { data: { attempts: atts }, headers: { 'X-CSRF-Token': csrf } })
  expect(up.ok()).toBeTruthy()

  // student home: one bar for the current book, 3 / 13; it opens the word list
  await page.goto('/home')
  await page.getByRole('button', { name: '开始', exact: true }).click({ force: true })
  await expect(page.getByTestId('book-progress-text').first()).toHaveText('3 / 13')
  await page.getByRole('button', { name: /查看单词表/ }).first().click()
  await expect(page).toHaveURL(new RegExp(`/books/${BOOK}/words`))
  const list = page.getByTestId('book-word-list')
  await expect(list.locator('[data-word-id]')).toHaveCount(13)
  await expect(list.locator('[data-status="mastered"]')).toHaveCount(3)
  await list.getByRole('button', { name: /已掌握/ }).click()
  await expect(list.locator('[data-word-id]')).toHaveCount(3)

  // teacher: 数据 opens on 按册; the bar says 3 / 13 and opens the same list
  const tctx = await browser.newContext()
  const tpage = await tctx.newPage()
  await teacherLogin(tpage)
  await tpage.goto('/teacher/data')
  await expect(tpage.getByRole('tab', { name: '按册' })).toHaveAttribute('aria-selected', 'true')
  const row = tpage.locator(`tr[data-student="${num}"]`)
  await expect(row.getByTestId('book-progress-text')).toHaveText('3 / 13')
  await row.getByRole('button', { name: /查看单词表/ }).click()
  await expect(tpage.getByTestId('book-word-list').locator('[data-status="mastered"]')).toHaveCount(3)
  await tpage.getByRole('dialog').getByText('关闭', { exact: true }).click()

  // teacher sets a graduation test (the book has 13 words: all of them)
  await tpage.goto('/teacher/assign')
  await tpage.getByRole('button', { name: '＋ 布置毕业测试' }).click()
  const dlg = tpage.getByRole('dialog')
  await dlg.getByRole('checkbox', { name, exact: true }).check()
  await dlg.getByRole('button', { name: /布置给 1 名学生/ }).click()
  await expect(tpage.getByText(/毕业测试（13 个词/)).toBeVisible()
  const testId = psql(`SELECT t.id FROM book_tests t JOIN book_test_takers k ON k.test_id = t.id WHERE k.student_id = '${sid}'`)[0][0]
  const statesBefore = psql(`SELECT word_id, has_mastered_once, review_stage, next_review_at, needs_relearn, last_correct_at FROM word_states WHERE student_id = '${sid}' ORDER BY word_id`)

  // student takes it: 10 right (one in capitals), 3 wrong; reload halfway to check resume
  await page.goto('/home')
  await page.getByRole('button', { name: '开始', exact: true }).click({ force: true })
  await page.locator(`[data-test-id="${testId}"]`).click()
  const byId = Object.fromEntries(words.map((w) => [w.id, w.text]))
  for (let i = 0; i < 13; i++) {
    if (i === 6) {
      await page.reload()
      await page.getByRole('button', { name: '开始', exact: true }).click({ force: true }).catch(() => {})
      if (!page.url().includes('/test/')) await page.goto(`/test/${testId}`)
    }
    const box = page.locator('[data-test-word]')
    await expect(box).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('progressbar', { name: '测试进度' })).toHaveAttribute('aria-valuenow', String(i))
    const wid = (await box.getAttribute('data-test-word'))!
    let answer = byId[wid]
    if (i === 0) answer = answer.toUpperCase()
    if (i >= 10) answer = answer + 'q'
    const next = page.getByRole('button', { name: i === 12 ? /交卷/ : /下一个/ })
    await expect(next).toBeDisabled()
    await page.keyboard.type(answer)
    await expect(page.getByTestId('test-answer')).toContainText(answer.slice(0, 1))
    await next.click()
    if (i < 12) await expect(box).not.toHaveAttribute('data-test-word', wid)
  }
  await expect(page.getByTestId('test-percent')).toHaveText('77%', { timeout: 15_000 })
  await expect(page.getByLabel('写错了')).toHaveCount(3)

  // database: 13 test attempts, completed 10/13, word states untouched (measurement only)
  expect(psql(`SELECT count(*) FROM attempts WHERE student_id = '${sid}' AND context = 'book_test' AND book_test_id = '${testId}'`)[0][0]).toBe('13')
  expect(psql(`SELECT correct_count, total_count, completed_at IS NOT NULL FROM book_test_takers WHERE test_id = '${testId}'`)[0]).toEqual(['10', '13', 't'])
  expect(psql(`SELECT word_id, has_mastered_once, review_stage, next_review_at, needs_relearn, last_correct_at FROM word_states WHERE student_id = '${sid}' ORDER BY word_id`)).toEqual(statesBefore)

  // teacher results
  await tpage.goto(`/teacher/tests/${testId}`)
  const srow = tpage.locator(`tr[data-student="${num}"]`)
  await expect(srow).toContainText('77%')
  await expect(srow).toContainText('10/13')
  await tpage.goto('/teacher/data')
  await expect(tpage.locator(`tr[data-student="${num}"]`)).toContainText('77%')

  // print: teacher, any book; the 默写版 hides the English
  await tpage.goto(`/teacher/print?book=${BOOK}`)
  const sheet = tpage.getByTestId('word-list-sheet')
  await expect(sheet.locator('tr[data-word]')).toHaveCount(13)
  await expect(sheet).toContainText(words[0].zh)
  await expect(sheet).toContainText(words[0].text)
  await tpage.getByRole('radio', { name: /默写版/ }).check()
  await expect(sheet).toContainText(words[0].zh)
  await expect(sheet).not.toContainText(words[0].text)
  await tctx.close()

  // print: student, granted books only
  await page.goto(`/print?book=${BOOK}`)
  await page.getByRole('button', { name: '开始', exact: true }).click({ force: true }).catch(() => {})
  if (!page.url().includes('/print')) await page.goto(`/print?book=${BOOK}`)
  await expect(page.getByTestId('word-list-sheet').locator('tr[data-word]')).toHaveCount(13)
  await expect(page.getByRole('combobox', { name: '选择册' }).locator('option')).toHaveCount(1)
})
