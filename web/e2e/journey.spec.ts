import { spawn, type ChildProcess } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

/**
 * SPEC 10.10.4: a student logs in → learns the fake unit → the next day (simulated server
 * clock) completes the review → the teacher sees correct data. Runs per viewport project.
 */

const ROOT = resolve(import.meta.dirname, '../..')
const UNIT = 'tb1-g3a-u1'
let api: ChildProcess | null = null

async function startApi(clockOffset = '') {
  if (api) {
    api.kill()
    await new Promise((r) => api!.once('exit', r))
  }
  api = spawn(resolve(ROOT, 'server/bin/e2e-server'), [], {
    env: {
      ...process.env,
      DATABASE_URL: 'postgres:///vocab_e2e?sslmode=disable',
      SIGNING_KEY: 'e2e-signing-key-0123456789abcdefghijklmn',
      CONTENT_DIR: resolve(ROOT, 'content'),
      STORAGE_DIR: resolve(ROOT, 'data/e2e-storage'),
      COOKIE_SECURE: 'false',
      AUTO_MIGRATE: 'true',
      LISTEN_ADDR: ':8081',
      DEV_CLOCK_OFFSET: clockOffset,
    },
    stdio: 'ignore',
  })
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch('http://localhost:8081/healthz')).ok) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('API did not start')
}

async function ensureTeacher() {
  await new Promise<void>((done) => {
    const p = spawn(resolve(ROOT, 'server/bin/e2e-vbadmin'), ['create-teacher', '-username', 'e2e-teacher', '-display-name', '测试老师'], {
      env: { ...process.env, DATABASE_URL: 'postgres:///vocab_e2e?sslmode=disable', SIGNING_KEY: 'e2e-signing-key-0123456789abcdefghijklmn', VBADMIN_PASSWORD: 'e2e-teacher-pass' },
      stdio: 'ignore',
    })
    p.on('exit', () => done()) // "already exists" on the second project is fine
  })
}

async function teacherApi(request: APIRequestContext) {
  const login = await request.post('/api/v1/auth/teacher/login', { data: { username: 'e2e-teacher', password: 'e2e-teacher-pass' } })
  expect(login.ok()).toBeTruthy()
  const csrf = (await login.json()).csrfToken as string
  const post = async (path: string, data: unknown) => {
    const r = await request.post('/api/v1' + path, { data, headers: { 'X-CSRF-Token': csrf } })
    expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy()
    return r.json()
  }
  return { post, get: async (path: string) => (await request.get('/api/v1' + path)).json() }
}

/** The start page (audio unlock, spec 9.6) appears after login and after every full reload. */
async function unlock(page: Page) {
  const start = page.getByRole('button', { name: /开始 ▶/ })
  await start.waitFor({ timeout: 10_000 })
  await start.click({ force: true })
}

async function jumpTo(page: Page, label: RegExp) {
  // the previous menu must have finished its exit animation before reopening
  await expect(page.locator('ol')).toHaveCount(0)
  await page.getByLabel('原型：跳转').click({ force: true })
  const item = page.locator('ol li button', { hasText: label })
  await expect(item).toHaveCount(1)
  await item.click()
  await expect(page.locator('ol')).toHaveCount(0)
}

test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(() => {
  api?.kill()
})

test('learn the unit, review the next day, teacher sees it', async ({ page, request }, info) => {
  const studentNumber = `e2e-${info.project.name}-${Date.now() % 100000}`
  const teacher = await teacherApi(request)
  const cls = await teacher.post('/classes', { name: `E2E ${info.project.name}`, textbookId: 'tb1' })
  await teacher.post(`/classes/${cls.id}/students`, { studentNumber, displayName: '小测试', password: 'pass1' })
  await teacher.post(`/classes/${cls.id}/assignments`, { unitId: UNIT })

  // ---- day 0: student logs in and learns the unit
  await page.addInitScript(() => localStorage.setItem('vb.dev', '1'))
  await page.goto('/login')
  await page.locator('input[autocomplete=username]').fill(studentNumber)
  await page.locator('input[type=password]').fill('pass1')
  await page.getByRole('button', { name: '登录' }).click()
  await unlock(page)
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

  const students = (await teacher.get(`/classes/${cls.id}/dashboard?unitId=${UNIT}`)).wordGrid.rows
  expect(students[0].masteredCount).toBe(words.length)
  expect((await teacher.get(`/classes/${cls.id}/dashboard`)).assignments[0].students[0].status).toBe('completed')

  // ---- day 1: the server clock moves forward; every word is due
  await startApi('25h')
  await page.goto('/home')
  await unlock(page)
  await expect(page.getByText(`今天要复习 ${words.length} 个词`)).toBeVisible()
  await page.getByText(`今天要复习 ${words.length} 个词`).click()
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
  await tpage.locator('input').first().fill('e2e-teacher')
  await tpage.locator('input[type=password]').fill('e2e-teacher-pass')
  await tpage.getByRole('button', { name: '登录' }).click()
  await expect(tpage.getByRole('heading', { name: '教师登录' })).toHaveCount(0)
  await tpage.goto(`/teacher/classes/${cls.id}/data`)
  await expect(tpage.getByText('小测试').first()).toBeVisible()
  await expect(tpage.getByText('100%').first()).toBeVisible()
  await tpage.close()
})
