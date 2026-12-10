import { expect, test, type Page } from '@playwright/test'
import { REMOTE, ensureTeacher, startApi, stopApi, studentLogin, teacherApi, unlock, TEACHER_PASS, TEACHER_USER } from './helpers'

/**
 * SPEC 10.10.4: a student logs in → learns the fake unit → the next day (simulated server
 * clock) completes the review → the teacher sees correct data. Runs per viewport project.
 */

const UNIT = 'tb1-g3a-u1'

async function jumpTo(page: Page, label: RegExp) {
  // the previous menu must have finished its exit animation before reopening
  await expect(page.locator('ol')).toHaveCount(0)
  await page.getByLabel('原型：跳转').click({ force: true })
  const item = page.locator('ol li button', { hasText: label })
  await expect(item).toHaveCount(1)
  await item.click()
  await expect(page.locator('ol')).toHaveCount(0)
}

test.skip(!!REMOTE, 'shifts the server clock and needs the tb1 fake unit: local only')

test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(async () => {
  await stopApi()
})

test('learn the unit, review the next day, teacher sees it', async ({ page, request }, info) => {
  const studentNumber = `e2e-${info.project.name}-${Date.now() % 100000}`
  const teacher = await teacherApi(request)
  // both viewport projects share the teacher; a group per project keeps their data apart
  const group = await teacher.post('/groups', { name: `E2E ${info.project.name}` })
  const created = await teacher.post('/students', { studentNumber, displayName: '小测试', password: 'pass1', groupIds: [group.id] })
  const assigned = await teacher.post('/assignments', { unitId: UNIT, studentIds: [created.student.id] })
  expect(assigned).toEqual({ created: 1, skipped: 0, granted: 0 }) // the student already has the book

  // ---- day 0: student logs in and learns the unit
  await page.addInitScript(() => localStorage.setItem('vb.dev', '1'))
  await studentLogin(page, studentNumber, 'pass1')
  await expect(page.getByText('Unit 1 On the Farm').first()).toBeVisible()

  // word list from the real (session-protected) pack
  const manifest = await (await page.request.get(`/api/v1/content/units/${UNIT}/manifest`)).json()
  const pack = await (await page.request.get(manifest.packUrl)).json()
  const words: { id: string; text: string }[] = pack.words

  await page.goto(`/unit/${UNIT}`)
  await unlock(page)
  // S1 for the first word through the normal UI
  await page.getByRole('button', { name: /下一个/ }).click({ timeout: 30_000 })
  // S5 (whole-word spelling) for every word, typed on the physical keyboard
  for (const w of words) {
    await jumpTo(page, new RegExp(`拼写 · ${w.text}$`))
    // wait until the previous word's screen has animated out
    await expect(page.getByText(/一次就拼对了/)).toHaveCount(0)
    await expect(page.getByText('听读音，自己拼出整个单词')).toHaveCount(1)
    await page.keyboard.type(w.text, { delay: 20 })
    await page.keyboard.press('Enter')
    await expect(page.getByText(/一次就拼对了/)).toBeVisible()
  }
  await jumpTo(page, /完成$/)
  await expect(page.getByText('单元完成！')).toBeVisible({ timeout: 20_000 })

  const dash = await teacher.get(`/units/${UNIT}/dashboard?groupId=${group.id}`)
  const students = dash.wordGrid.rows
  expect(students).toHaveLength(1)
  expect(students[0].masteredCount).toBe(words.length)
  expect(dash.students[0].status).toBe('completed')

  // ---- day 1: the server clock moves forward; every word is due
  await startApi('25h')
  await page.goto('/home')
  await unlock(page)
  await expect(page.getByText(`${words.length} 个词待复习`)).toBeVisible()
  await page.getByRole('link', { name: '开始复习' }).click()
  const textOf = new Map(words.map((w) => [w.id, w.text]))
  for (let i = 0; i < words.length; i++) {
    const mc = page.getByTestId('mc')
    await expect(mc).toBeVisible()
    const wordId = (await mc.getAttribute('data-word-id'))!
    const kind = await mc.getAttribute('data-mc')
    const key = kind === 'listen_spelling' ? textOf.get(wordId)! : wordId
    await mc.locator(`[data-option="${key}"]`).click()
    await expect(page.getByTestId('mc').and(page.locator(`[data-word-id="${wordId}"]`))).toHaveCount(0, { timeout: 5000 })
  }
  await expect(page.getByText('今天的复习完成啦！')).toBeVisible()

  // ---- teacher sees the review reflected (every word moved to review stage 1)
  const studentId = students[0].studentId
  await page.getByText('回到首页', { exact: true }).click()
  await expect.poll(async () => {
    const detail = await teacher.get(`/students/${studentId}/progress`)
    return detail.wordStates.filter((s: { reviewStage: number }) => s.reviewStage === 1).length
  }).toBe(words.length)

  // teacher UI shows the student as fully mastered in the grid
  const tpage = await page.context().browser()!.newPage({ viewport: page.viewportSize()! })
  await tpage.goto('/teacher')
  await tpage.locator('input').first().fill(TEACHER_USER)
  await tpage.locator('input[type=password]').fill(TEACHER_PASS)
  await tpage.getByRole('button', { name: '登录' }).click()
  await expect(tpage.getByRole('heading', { name: '教师登录' })).toHaveCount(0)
  await tpage.goto(`/teacher/data?unit=${UNIT}&group=${group.id}`)
  await expect(tpage.getByText('小测试').first()).toBeVisible()
  await expect(tpage.getByText('100%').first()).toBeVisible()
  // the student list (filtered by the project's group) and the content preview
  await tpage.goto(`/teacher/students?group=${group.id}`)
  await expect(tpage.getByRole('link', { name: '小测试' })).toBeVisible()
  await expect(tpage.getByText('三年级上册').first()).toBeVisible()
  await tpage.goto('/teacher/content')
  await expect(tpage.getByText(words[0].text, { exact: true }).first()).toBeVisible()
  await expect(tpage.getByRole('button', { name: '布置给学生…' })).toBeVisible()
  await tpage.close()
})
