import { expect, test, type Page } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, studentLogin, teacherApi, unlock } from './helpers'

test.skip(!!process.env.E2E_CONTENT?.includes('pep-test'), 'uses the default tb1 book')
test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(stopApi)

async function capture(page: Page, name: string) {
  if (!process.env.E2E_SHOTS) return
  // Stage entry uses a JS-driven spring that screenshot({animations:'disabled'}) cannot finish.
  await page.evaluate(() => document.fonts.ready)
  if (name.endsWith('-listen') || name.endsWith('-choose')) {
    await expect(page.locator('[data-stage]')).toHaveCSS('opacity', '1')
    await page.waitForTimeout(550)
  }
  await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, scale: 'css', animations: 'disabled' })
}

test('graduation test recovers from a failed pack and keeps offline answers with their owner', async ({ page, request }, info) => {
  const teacher = await teacherApi(request)
  const prefix = `e2e-qa-${info.project.name}-${Date.now() % 100000}`
  const studentIds: string[] = []
  for (const n of [1, 2]) {
    const created = await teacher.post('/students', {
      studentNumber: prefix + n, displayName: '测试生' + n, password: 'pass1', bookIds: ['tb1-g3a'],
    })
    studentIds.push(created.student.id)
  }
  const { id } = await teacher.post('/book-tests', { bookId: 'tb1-g3a', studentIds, size: 30 })
  const open = page.locator(`[data-test-id="${id}"]`)
  const progress = page.getByRole('progressbar', { name: '测试进度' })
  const logout = async () => {
    await page.getByRole('link', { name: /先休息/ }).click()
    await page.getByRole('button', { name: '退出', exact: true }).click()
    await expect(page).toHaveURL(/\/login$/)
  }

  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const manifest = '**/content/units/tb1-g3a-u1/manifest'
  await page.route(manifest, (r) => r.abort())
  await studentLogin(page, prefix + 1, 'pass1')
  await open.click()
  await expect(page.getByRole('alert')).toContainText('测试内容')
  await page.unroute(manifest)
  await page.getByRole('button', { name: '再试一次' }).click()
  await expect(page.getByTestId('test-answer')).toBeVisible()
  await page.getByRole('button', { name: '再听一遍' }).click()
  await expect(page.getByRole('button', { name: /下一个/ })).toBeDisabled()
  await capture(page, `${info.project.name}-exam`)
  const answers = `**/me/book-tests/${id}/answers`
  await page.route(answers, (r) => r.abort())
  await page.keyboard.type('hello')
  await page.keyboard.press('Enter')
  await expect(progress).toHaveAttribute('aria-valuenow', '1')
  await logout()
  await page.unroute(answers)

  await studentLogin(page, prefix + 2, 'pass1')
  await open.click()
  await expect(progress).toHaveAttribute('aria-valuenow', '0')
  await logout()

  await studentLogin(page, prefix + 1, 'pass1')
  await open.click()
  await expect(progress).toHaveAttribute('aria-valuenow', '1')
  const detail = await teacher.get('/book-tests/' + id)
  expect(detail.students.find((s: { studentId: string }) => s.studentId === studentIds[0]).answers[0].answer).toBe('hello')
  expect(detail.students.find((s: { studentId: string }) => s.studentId === studentIds[1]).answeredCount).toBe(0)
  // Work through the rest offline. No score until the server receives every answer.
  await page.route(answers, (r) => r.abort())
  for (let n = 1; n < detail.test.wordCount; n++) {
    await expect(progress).toHaveAttribute('aria-valuenow', String(n))
    await page.getByRole('button', { name: /不会写，跳过/ }).click()
  }
  await expect(page.getByText(/答案还没保存好/)).toBeVisible()
  await expect(page.getByTestId('test-percent')).toHaveCount(0)
  await page.unroute(answers)
  await page.getByRole('button', { name: '再试一次' }).click()
  await expect(page.getByTestId('test-percent')).toHaveText('0%')
  await capture(page, `${info.project.name}-test`)
  await expect(page.getByLabel('写错了')).toHaveCount(detail.test.wordCount)
  expect(errors).toEqual([])
})

test('unit completion waits for confirmation, retries and restarts from S1 on replay', async ({ page, request }, info) => {
  const teacher = await teacherApi(request)
  const num = `e2e-save-${info.project.name}-${Date.now() % 100000}`
  await teacher.post('/students', { studentNumber: num, displayName: '学习进度', password: 'pass1', bookIds: ['tb1-g3a'] })
  await studentLogin(page, num, 'pass1')
  const unitId = 'tb1-g3a-u1'
  const route = `/unit/${unitId}`
  const manifest = await (await page.request.get(`/api/v1/content/units/${unitId}/manifest`)).json()
  const pack = await (await page.request.get(manifest.packUrl)).json()
  const attempts = pack.words.map((w: { id: string }) => ({
    id: crypto.randomUUID(), unitId, wordId: w.id, context: 'learn', activity: 'S5_spell',
    correct: true, hintsUsed: 0, clientTs: new Date().toISOString(),
  }))
  const csrf = (await page.context().cookies()).find((c) => c.name === 'vb_csrf')!.value
  expect((await page.request.post('/api/v1/me/attempts:batch', {
    data: { attempts }, headers: { 'X-CSRF-Token': csrf },
  })).ok()).toBeTruthy()
  await page.goto(route)
  await unlock(page)
  await expect(page.locator('[data-stage="S1"]')).toBeVisible({ timeout: 20_000 })
  await capture(page, `${info.project.name}-listen`)
  await page.getByRole('button', { name: /下一个/ }).click()
  await expect(page.locator('[data-stage="S2"]')).toBeVisible()
  await page.reload()
  await unlock(page)
  await expect(page.locator('[data-stage="S2"]')).toBeVisible({ timeout: 20_000 })

  await capture(page, `${info.project.name}-choose`)
  const progress = `**/me/units/${unitId}/progress`
  await page.route(progress, (r) => r.request().postDataJSON().completed ? r.abort() : r.continue())
  await page.getByLabel('原型：跳转').click()
  await page.locator('ol li button', { hasText: /完成$/ }).click()
  await expect(page.getByRole('alert')).toContainText('进度还没保存好')
  await expect(page).toHaveURL(route)
  await capture(page, `${info.project.name}-retry`)
  await page.unroute(progress)
  await page.getByRole('button', { name: '再试一次' }).click()
  await expect(page.getByText('单元完成！')).toBeVisible()
  await page.goto(route)
  await unlock(page)
  await expect(page.locator('[data-stage="S1"]')).toBeVisible({ timeout: 20_000 })
})
