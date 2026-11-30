import { expect, test } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, studentLogin, teacherApi, unlock, TEACHER_PASS, TEACHER_USER } from './helpers'

/**
 * Grade / semester (当前册): the teacher sets a student's book, the student's home opens on it,
 * the child can browse every other book (earlier or later) and open any unit there, and a
 * change made in the teacher UI shows up on the student's home.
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

test('student home follows the 当前册; every book stays open', async ({ page, browser, request }, info) => {
  const teacher = await teacherApi(request)
  const studentNumber = `e2e-book-${info.project.name}-${Date.now() % 100000}`
  const created = await teacher.post('/students', { studentNumber, displayName: '小册子', password: 'pass1', currentBookId: 'pep-test-g4a' })
  expect(created.student.currentBookId).toBe('pep-test-g4a')
  const bookOptions = page.getByRole('group', { name: '选择册' })
  const heading = page.getByRole('heading', { name: /单元地图/ })

  // opens on the student's book: 四年级上册
  await studentLogin(page, studentNumber, 'pass1')
  await expect(heading).toHaveText(/四年级上册/)
  await expect(bookOptions.getByRole('button')).toHaveCount(12)
  await expect(bookOptions.getByRole('button', { name: '四年级上册' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Unit 1 Helping at home')).toBeVisible()

  // back one book, then jump to 三年级上册 (7 units)
  await page.getByRole('button', { name: '上一册' }).click()
  await expect(heading).toHaveText(/三年级下册/)
  await bookOptions.getByRole('button', { name: '三年级上册' }).click()
  await expect(heading).toHaveText(/三年级上册/)
  for (const t of ['Unit 1 Making friends', 'Unit 3 Our animal friends', 'Unit 6 Useful numbers', 'Revision Being a good guest'])
    await expect(page.getByText(t)).toBeVisible()

  // forward to a later book and open a unit there (learning ahead is allowed)
  await bookOptions.getByRole('button', { name: '六年级下册' }).click()
  await expect(page.getByRole('button', { name: '下一册' })).toBeDisabled()
  await page.getByText('Unit 1 How tall are you?').click()
  await expect(page).toHaveURL(/\/unit\/pep-test-g6b-u1/)
  await expect(page.getByText('taller').first()).toBeVisible({ timeout: 15_000 })

  // and an earlier one (review)
  await page.goto('/home')
  await unlock(page) // a full page load goes through the start (audio unlock) screen
  await bookOptions.getByRole('button', { name: '一年级上册' }).click()
  await expect(page.getByRole('button', { name: '上一册' })).toBeDisabled()
  await page.getByText('Unit 1 Hello!').click()
  await expect(page).toHaveURL(/\/unit\/pep-test-g1a-u1/)
  await expect(page.getByText('hello').first()).toBeVisible({ timeout: 15_000 })

  // the teacher changes the book in the teacher UI → the student's home opens on it
  const tctx = await browser.newContext()
  const tpage = await tctx.newPage()
  await tpage.goto('/teacher')
  await tpage.locator('input').first().fill(TEACHER_USER)
  await tpage.locator('input[type=password]').fill(TEACHER_PASS)
  await tpage.getByRole('button', { name: '登录' }).click()
  await expect(tpage.getByRole('heading', { name: '教师登录' })).toHaveCount(0)
  await tpage.goto(`/teacher/students/${created.student.id}`)
  const select = tpage.locator('label', { hasText: '当前册' }).locator('select')
  await expect(select).toHaveValue('pep-test-g4a')
  await select.selectOption({ label: '二年级下册' })
  await expect(tpage.getByText('当前册已保存')).toBeVisible()
  await tctx.close()

  await page.goto('/home')
  await unlock(page) // a full page load goes through the start (audio unlock) screen
  await expect(heading).toHaveText(/二年级下册/)
  await expect(page.getByText('Unit 1 Put on my coat!')).toBeVisible()
})
