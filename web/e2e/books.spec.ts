import { expect, test } from '@playwright/test'
import { ensureTeacher, psql, startApi, stopApi, studentLogin, teacherApi, unlock, TEACHER_PASS, TEACHER_USER } from './helpers'

/**
 * Book access (decisions.md #75): a student sees only the books granted to them; the teacher
 * grants books in the teacher UI (bulk), the student switches between their books from 我的书,
 * a grant can be undone only before the student learns in the book, and the server refuses an
 * ungranted book even when asked directly. Every grant / undo / current-book change is logged.
 * Needs the multi-book PEP practice content: E2E_CONTENT=<repo>/data/pep-test/content.
 */

test.skip(!process.env.E2E_CONTENT?.includes('pep-test'), 'needs E2E_CONTENT=…/data/pep-test/content')

test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(async () => {
  await stopApi()
})

test('only granted books; grant, switch, undo, refuse', async ({ page, browser, request }, info) => {
  test.setTimeout(120_000)
  const teacher = await teacherApi(request)
  const studentNumber = `e2e-book-${info.project.name}-${Date.now() % 100000}`
  const name = `小册子${info.project.name}`
  const created = await teacher.post('/students', { studentNumber, displayName: name, password: 'pass1', bookIds: ['pep-test-g4a'] })
  const sid = created.student.id as string
  const heading = page.getByRole('heading', { name: /单元地图/ })

  // one book: the map shows 四年级上册 only
  await studentLogin(page, studentNumber, 'pass1')
  await expect(heading).toHaveText(/四年级上册/)
  await expect(page.getByText('Unit 1 Helping at home')).toBeVisible()
  await expect(page.getByText('Unit 1 Making friends')).toHaveCount(0)
  // the server refuses an ungranted book even when asked directly
  expect((await page.request.get('/api/v1/content/units/pep-test-g3a-u1/manifest')).status()).toBe(403)
  const cat = await (await page.request.get('/api/v1/content/units')).json()
  expect(cat.books.map((b: { id: string }) => b.id)).toEqual(['pep-test-g4a'])

  // the teacher grants 三年级上册 from the student list (bulk)
  const tctx = await browser.newContext()
  const tpage = await tctx.newPage()
  await tpage.goto('/teacher')
  await tpage.locator('input').first().fill(TEACHER_USER)
  await tpage.locator('input[type=password]').fill(TEACHER_PASS)
  await tpage.getByRole('button', { name: '登录' }).click()
  await expect(tpage.getByRole('heading', { name: '教师登录' })).toHaveCount(0)
  await tpage.goto('/teacher/students')
  await tpage.getByRole('checkbox', { name: `选择 ${name}`, exact: true }).check()
  await tpage.getByRole('combobox', { name: '开通册' }).selectOption({ label: '三年级上册' })
  await expect(tpage.getByText(/已给 1 名学生开通《三年级上册》/)).toBeVisible()

  // the student now has two books; switches from 我的书 (side rail)
  await page.goto('/home')
  await unlock(page)
  await expect(page.getByRole('group', { name: '选择册' }).getByRole('button')).toHaveCount(2)
  await expect(heading).toHaveText(/四年级上册/) // a new (earlier) book does not move the child's home
  await page.getByRole('link', { name: '我的书' }).click()
  await page.getByRole('region', { name: '三年级上册' }).getByRole('button', { name: '设为当前' }).click()
  await page.goto('/home')
  await unlock(page)
  await expect(heading).toHaveText(/三年级上册/)
  await expect(page.getByText('Unit 1 Making friends')).toBeVisible()
  expect((await page.request.get('/api/v1/content/units/pep-test-g3a-u1/manifest')).status()).toBe(200)

  // undo: 四年级上册 is untouched → can be undone; 三年级上册 after learning → locked
  await page.getByText('Unit 1 Making friends').click()
  await expect(page).toHaveURL(/\/unit\/pep-test-g3a-u1/)
  await expect.poll(() => psql(`SELECT count(*) FROM unit_progress WHERE student_id = '${sid}' AND unit_id = 'pep-test-g3a-u1'`)[0][0], { timeout: 20_000 }).not.toBe('0')
  await tpage.goto(`/teacher/students/${sid}`)
  const g4a = tpage.locator('li[data-book="pep-test-g4a"]')
  const g3a = tpage.locator('li[data-book="pep-test-g3a"]')
  await expect(g3a).toContainText('一直有效')
  await g4a.getByRole('button', { name: '取消开通' }).click()
  await tpage.getByRole('dialog').getByRole('button', { name: '取消开通' }).click()
  await expect(tpage.getByText('已取消《四年级上册》的开通。')).toBeVisible()
  await expect(g4a).toHaveCount(0)
  await tctx.close()

  await page.goto('/home')
  await unlock(page)
  await expect(heading).toHaveText(/三年级上册/)
  expect((await page.request.get('/api/v1/content/units/pep-test-g4a-u1/manifest')).status()).toBe(403)
  // opening an ungranted unit by its URL says so and offers the way home (no endless loading)
  await page.goto('/unit/pep-test-g4a-u1')
  await unlock(page).catch(() => {})
  if (!page.url().includes('/unit/')) await page.goto('/unit/pep-test-g4a-u1')
  await expect(page.getByText('这本书还没有开通，请找老师开通。')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: '回首页' }).click()
  await expect(heading).toHaveText(/三年级上册/)

  // every change is in the history
  expect(psql(`SELECT action, book_id, source FROM book_grant_events WHERE student_id = '${sid}' ORDER BY created_at, action`)).toEqual([
    ['grant', 'pep-test-g4a', 'teacher'],
    ['grant', 'pep-test-g3a', 'teacher'],
    ['undo', 'pep-test-g4a', 'teacher'],
  ])
  expect(psql(`SELECT changed_by, coalesce(to_book_id, '') FROM current_book_events WHERE student_id = '${sid}' ORDER BY created_at`)).toEqual([
    ['student', 'pep-test-g3a'],
  ])
  expect(psql(`SELECT book_id FROM book_grants WHERE student_id = '${sid}'`)).toEqual([['pep-test-g3a']])
})
