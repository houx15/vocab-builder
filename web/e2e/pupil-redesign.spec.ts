import { execFileSync } from 'node:child_process'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Pupil redesign E2E walks against the redesigned 2-tab pupil workspace (任务, 自学):
 * - 5 core child walks verifying teacher pages after each walk
 * - Offline (`context.setOffline`) & two-pupil-on-one-device walks covering Pieces A–E & Walk notes
 */
const BASE = process.env.E2E_BASE!
const PG_URL = process.env.E2E_PG_URL!
const TEACHER_USER = process.env.E2E_TEACHER_USER!
const TEACHER_PASS = process.env.E2E_TEACHER_PASS!

test.skip(
  !BASE || !PG_URL || !TEACHER_USER || !TEACHER_PASS,
  'Set E2E_BASE, E2E_PG_URL, E2E_TEACHER_USER and E2E_TEACHER_PASS for a dedicated pupil test environment.',
)

async function makeTestJpegB64(page: Page): Promise<string> {
  return page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 64
    c.height = 64
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fffdf8'
    ctx.fillRect(0, 0, 64, 64)
    ctx.fillStyle = '#293a31'
    ctx.fillText('ok', 16, 36)
    return c.toDataURL('image/jpeg', 0.85).split(',')[1]
  })
}

function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 900 + 100)}`
}

async function csrfOf(request: APIRequestContext): Promise<Record<string, string>> {
  const state = await request.storageState()
  const tok = state.cookies.find((c) => c.name === 'vb_csrf')?.value ?? ''
  return tok ? { 'X-CSRF-Token': tok } : {}
}

async function apiLoginTeacher(request: APIRequestContext): Promise<Record<string, string>> {
  const res = await request.post(`${BASE}/api/v1/auth/teacher/login`, {
    data: { username: TEACHER_USER, password: TEACHER_PASS },
  })
  expect(res.ok(), `teacher login failed: ${res.status()}`).toBeTruthy()
  return csrfOf(request)
}

async function createTempStudent(
  request: APIRequestContext,
  displayName: string,
  books: string[] = ['tb1-g3a'],
): Promise<{ id: string; studentNumber: string; password: string; displayName: string }> {
  const csrf = await apiLoginTeacher(request)
  const studentNumber = uid('95')
  const password = 'leaf42'
  const res = await request.post(`${BASE}/api/v1/students`, {
    headers: csrf,
    data: { studentNumber, displayName, password },
  })
  expect(res.ok(), `create student failed: ${res.status()}`).toBeTruthy()
  const created = (await res.json()) as { student?: { id: string }; id?: string }
  const id = created.student?.id ?? created.id ?? ''
  expect(id, 'missing created student id').toBeTruthy()
  if (books.length > 0) {
    const gr = await request.post(`${BASE}/api/v1/students:grantBooks`, {
      headers: csrf,
      data: { studentIds: [id], bookIds: books },
    })
    expect(gr.ok(), `grant books failed: ${gr.status()} ${await gr.text()}`).toBeTruthy()
  }
  return { id, studentNumber, password, displayName }
}

async function cleanupStudent(request: APIRequestContext, studentId: string, taskId?: string) {
  const csrf = await apiLoginTeacher(request)
  if (taskId) {
    await request.post(`${BASE}/api/v1/tasks/${taskId}/cancel`, { headers: csrf }).catch(() => undefined)
  }
  await request.delete(`${BASE}/api/v1/students/${studentId}`, { headers: csrf }).catch(() => undefined)
}

async function loginStudentUI(page: Page, studentNumber: string, password: string, expectHome = false) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.locator('input[autocomplete="username"]').fill(studentNumber)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(expectHome ? /\/home/ : /\/(start|home)/, { timeout: 10_000 })
}

async function loginTeacherUI(page: Page) {
  await page.goto(`${BASE}/teacher/login`, { waitUntil: 'networkidle' })
  await page.locator('input[autocomplete="username"], input').first().fill(TEACHER_USER)
  await page.locator('input[type="password"]').fill(TEACHER_PASS)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL(/\/teacher\/data/, { timeout: 10_000 })
}

/** Tap every sentence/word on UnitReadPage so full-listen guard is satisfied honestly (Piece A / Walk #7). */
async function completeUnitReadAllItems(page: Page) {
  const items = page.locator('button[data-read-item]')
  await expect(items.first()).toBeVisible({ timeout: 10_000 })
  const count = await items.count()
  for (let i = 0; i < count; i++) {
    await items.nth(i).click()
    await expect(items.nth(i)).toHaveAttribute("data-heard", "1")
  }
  await page.getByRole('button', { name: '完成本单元点读' }).click()
  await page.getByRole('button', { name: /回到任务|返回单元/ }).click()
}

async function finishPaper(page: Page, n = 13) {
  await page.getByRole('button', { name: /开始听写/ }).click()
  for (let i = 0; i < n; i++) await page.getByRole('button', { name: /下一个|写好了/ }).click()
}

async function addPhoto(page: Page) {
  const photo = Buffer.from(await makeTestJpegB64(page), 'base64')
  await page.locator('input[type=file]').last().setInputFiles({ name: 'paper.jpg', mimeType: 'image/jpeg', buffer: photo })
  await page.getByRole("img", {name: "第 1 张照片"}).waitFor()
  await page.getByRole("checkbox", {name: /只有答题区/}).check()
  await expect(page.getByRole('button', { name: /提交给老师/ })).toBeEnabled()
}

test.describe('Pupil redesign walks + offline & two-pupil resilience', () => {
  test('Walk 1: first day 3-seed picker, 0-leaf empty bar, < 300 KB first-screen images, reload stays on /home', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '小芽初体验', ['tb1-g3a'])
    try {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      const page = await ctx.newPage()

      let imgBytes = 0
      page.on('response', (res) => {
        if (res.url().includes('/art/sprouts/') && res.status() === 200) {
          const cl = Number(res.headers()['content-length'] ?? 0)
          if (cl > 0) imgBytes += cl
        }
      })

      await loginStudentUI(page, pupil.studentNumber, pupil.password)
      await expect(page.getByRole('heading', { name: '挑一颗种子，种进你的草地' })).toBeVisible()
      await page.locator('[data-sprout-option="sprout1"]').click()
      await page.getByRole('button', { name: /种下小陶盆芽/ }).click()
      await page.waitForURL(/\/home/, { timeout: 10_000 })

      // 0 leaves -> empty 0% progress bar, never crying on first day, calm empty state
      await expect(page.getByTestId('habitat-leaves')).toContainText('0 片')
      await expect(page.locator('.habitat-card')).not.toHaveAttribute('data-mood', 'wilting')
      const barWidth = await page.locator('.habitat-progress-track > span').evaluate((el) => (el as HTMLElement).style.width)
      expect(barWidth).toBe('0%')
      await expect(page.getByText('今天没有新任务')).toBeVisible()
      expect(imgBytes).toBeLessThan(300 * 1024)

      // Walk #2: reloading /home stays directly on /home (NO "回来啦 / 进入花园" interstitial!)
      await page.reload({ waitUntil: 'networkidle' })
      expect(page.url()).toContain('/home')
      await expect(page.getByTestId('habitat-leaves')).toContainText('0 片')

      // Verify teacher sees the new pupil on 学生 page
      const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const tPage = await tCtx.newPage()
      await loginTeacherUI(tPage)
      await tPage.getByRole('link', { name: '学生' }).first().click()
      await tPage.waitForURL(/\/teacher\/students/)
      await tPage.getByPlaceholder('搜索姓名或学号').fill(pupil.studentNumber)
      await expect(tPage.locator('tbody').getByText(pupil.displayName).first()).toBeVisible()

      await ctx.close()
      await tCtx.close()
    } finally {
      await cleanupStudent(request, pupil.id)
    }
  })

  test('Walk 2: complete a 3-module task end-to-end (honest full reading + words + dictation) and verify teacher matches', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '任务全通生', ['tb1-g3a'])
    const csrf = await apiLoginTeacher(request)
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    const taskRes = await request.post(`${BASE}/api/v1/tasks`, {
      headers: csrf,
      data: {
        requestId: crypto.randomUUID(),
        studentIds: [pupil.id],
        dueDate: tomorrow,
        units: [{ unitId: 'tb1-g3a-u1', modules: ['read', 'learn', 'dictate'] }],
      },
    })
    expect(taskRes.ok(), `create task failed: ${taskRes.status()}`).toBeTruthy()
    const createdTask = (await taskRes.json()) as { id: string }
    try {
      // 1. Phone 390x844 above-the-fold check for first task + CTA button
      const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
      const phonePage = await phoneCtx.newPage()
      await loginStudentUI(phonePage, pupil.studentNumber, pupil.password)
      await phonePage.locator('[data-sprout-option="sprout2"]').click()
      await phonePage.getByRole('button', { name: /种下草地小芽/ }).click()
      await phonePage.waitForURL(/\/home/)
      const firstBtn = phonePage.locator(`[data-task-id="${createdTask.id}"] .task-board[data-state="next"]`)
      await expect(firstBtn).toBeVisible()
      const box = await firstBtn.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.y + box!.height).toBeLessThan(780)

      // Include the scrolling shell, which can overflow independently of the document.
      for (const [width, height] of [[1180,820],[1180,690],[1024,768],[1024,650],[1366,1024]]) {
        await phonePage.setViewportSize({ width, height })
        await phonePage.evaluate(() => document.fonts.ready.then(() => true))
        const overflow = await phonePage.locator('.pupil-home').evaluate(home => {
          let excess = 0
          for (let el: Element | null = home; el; el = el.parentElement) {
            excess = Math.max(excess, el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth)
          }
          return excess
        })
        expect(overflow, `${width} × ${height}`).toBeLessThanOrEqual(1)
      }
      await phonePage.setViewportSize({width:390,height:844})

      // 2. Complete 点读 via real UnitReadPage UI: clicking early is refused; hearing all items completes it!
      await phonePage.locator(`[data-task-id="${createdTask.id}"] button`, { hasText: '点读' }).click()
      await phonePage.waitForURL(/\/read\/tb1-g3a-u1/)
      await phonePage.getByRole('button', { name: /完成点读/ }).click()
      await expect(phonePage.getByText(/还有 .* 句没听完/)).toBeVisible()
      await completeUnitReadAllItems(phonePage)
      await phonePage.waitForURL(/\/home/)
      await expect(phonePage.locator(`[data-task-id="${createdTask.id}"] .task-board[data-state="done"]`, { hasText: '点读' })).toBeVisible()

      // 3. Complete 单词 (S5_spell + unit_quiz for every word in tb1-g3a-u1)
      const unitPack = (await (await phonePage.request.get(`${BASE}/content/tb1/tb1-g3a-u1/pack.126133e960.json`)).json()) as {
        words: { id: string; text: string }[]
      }
      await phonePage.evaluate(() => localStorage.setItem('vb.dev', '1'))
      await phonePage.locator(`[data-task-id="${createdTask.id}"] button`, { hasText: '单词' }).click()
      const jump = async (label: RegExp, i = 0) => {
        await phonePage.getByRole('button', { name: '原型：跳转' }).click()
        await phonePage.locator('ol li button').filter({ hasText: label }).nth(i).click()
        await expect(phonePage.getByRole('heading', { name: '原型：跳到任意环节' })).toHaveCount(0)
      }
      for (let i = 0; i < unitPack.words.length; i++) {
        await jump(/拼写 ·/, i)
        const spelling = phonePage.locator('[data-stage="S5"] [data-qa-type]')
        await expect(spelling).toBeVisible()
        await phonePage.keyboard.type((await spelling.getAttribute('data-qa-type'))!)
        await phonePage.keyboard.press('Enter')
        await expect(phonePage.locator('[data-stage="S5"] [data-qa-next]')).toBeVisible()
      }
      await jump(/单元小测/)
      for (const _ of unitPack.words) {
        const answer = await phonePage.locator('[data-stage="UQ"] [data-qa-next]').first().elementHandle()
        await answer!.click()
        await answer!.waitForElementState('hidden')
      }
      await expect(phonePage.locator('[data-stage="UQ"]')).toHaveCount(0)
      await phonePage.goto(`${BASE}/home`, { waitUntil: 'networkidle' })
      await expect(phonePage.locator('.task-board[data-state="done"]', { hasText: '单词' })).toBeVisible()

      // 4. Hand in a generated photo from the real paper page.
      await phonePage.locator(`[data-task-id="${createdTask.id}"] button`, { hasText: '听写' }).click()
      await finishPaper(phonePage, unitPack.words.length)
      await addPhoto(phonePage)
      await phonePage.getByRole('button', { name: /提交给老师/ }).click()
      await expect(phonePage.getByRole('heading', { name: '已交给老师' })).toBeVisible()

      // 5. Reload /home: the finished boards stay available.
      await phonePage.goto(`${BASE}/home`, { waitUntil: 'networkidle' })
      await expect(phonePage.getByText('全部完成啦')).toBeVisible()
      const card = phonePage.locator(`[data-task-id="${createdTask.id}"]`)
      await expect(card.locator('.task-board[data-state="done"]', { hasText: '点读' })).toBeVisible()
      await expect(card.locator('.task-board[data-state="done"]', { hasText: '单词' })).toBeVisible()
      await expect(card.locator('.task-board[data-state="done"]', { hasText: /听写.*已交卷/ })).toBeVisible()
      await expect(phonePage.getByTestId('habitat-leaves')).toContainText(`${unitPack.words.length} 片`)

      // 6. Check teacher TaskDetailPage shows the exact same 3-module completion + pending mark
      const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const tPage = await tCtx.newPage()
      await loginTeacherUI(tPage)
      await tPage.goto(`${BASE}/teacher/tasks/${createdTask.id}`, { waitUntil: 'networkidle' })
      await expect(tPage.locator('tbody').getByText(pupil.displayName).first()).toBeVisible()
      await expect(tPage.getByText(/已交卷|待复核/).first()).toBeVisible()

      await phoneCtx.close()
      await tCtx.close()
    } finally {
      await cleanupStudent(request, pupil.id, createdTask.id)
    }
  })

  test('Walk 3: self-study dictation (selfCheck) mid-session reload & SelfCheckStep draft persistence + 自由练听写', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '自学听写生', ['tb1-g3a'])
    try {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      const page = await ctx.newPage()
      await loginStudentUI(page, pupil.studentNumber, pupil.password)
      await page.locator('[data-sprout-option="sprout3"]').click()
      await page.getByRole('button', { name: /种下叶荚小芽/ }).click()
      await page.waitForURL(/\/home/)

      // Verify 自由练听写 (Piece E / Codex 9) exists in 自学 and opens private demo without touching server papers
      await page.getByRole('link', { name: '自学' }).first().click()
      await page.waitForURL(/\/books/)
      await expect(page.getByRole('link', { name: /自由练听写/ })).toBeVisible()
      await page.locator('[data-unit-id="tb1-g3a-u2"]').click()
      await page.waitForURL(/\/books\/tb1-g3a\/units\/tb1-g3a-u2/)

      // Start selfCheck dictation
      await page.locator('.unit-hub-mod-card', { hasText: '听写' }).click()
      await page.waitForURL(/\/dictation\//)
      const dictUrl = page.url()
      await page.getByRole('button', { name: /开始听写/ }).click()
      await page.getByRole('button', { name: /下一个|写好了/ }).click()
      // Reload directly stays on /dictation/:id (Walk #2) and keeps position 2!
      await page.reload({ waitUntil: 'networkidle' })
      expect(page.url()).toBe(dictUrl)
      await expect(page.getByText(/第\s*2\s*个/)).toBeVisible()

      // Jump to SelfCheckStep by clicking through remaining words, toggle word 1 wrong, reload -> draft preserved (Piece B)!
      for (let i = 0; i < 12; i++) {
        const nextBtn = page.getByRole('button', { name: /下一个|写好了/ })
        if (await nextBtn.isVisible()) await nextBtn.click()
      }
      await expect(page.getByRole('heading', { name: '对照答案自己批改' })).toBeVisible()
      const firstSpellBtn = page.locator('[aria-label="第 1 题自查"] button', { hasText: '拼写对' })
      await firstSpellBtn.click()
      await expect(page.locator('[aria-label="第 1 题自查"] button', { hasText: '拼写错' })).toBeVisible()
      await page.reload({ waitUntil: 'networkidle' })
      // Marked wrong item MUST survive reload via IndexedDB draft!
      await expect(page.locator('[aria-label="第 1 题自查"] button', { hasText: '拼写错' })).toBeVisible()

      // Submit selfCheck via UI -> wait for published result, then check home leaves & teacher queue
      const paperId = dictUrl.split('/dictation/')[1].split('?')[0]
      await page.route('**/check', async route => {
        const count = await page.evaluate(async () => {
          const db = indexedDB.open('vb-pupil-outbox-v1')
          return new Promise<number>(resolve => {
            db.onsuccess = () => {
              const read = db.result.transaction('outbox').objectStore('outbox').count()
              read.onsuccess = () => resolve(read.result)
            }
          })
        })
        expect(count).toBeGreaterThan(0)
        await route.continue()
      })
      await page.getByRole('button', { name: /完成自查/ }).click()
      await expect(page.getByRole('heading', { name: '听写结果' })).toBeVisible({ timeout: 8000 })
      await expect(page.getByText(/拼写\s*12\s*\/\s*13/)).toBeVisible()
      await page.goto(`${BASE}/home`, { waitUntil: 'networkidle' })
      await expect(page.getByTestId('habitat-leaves')).toHaveText('0 片')
      await expect(page.getByText('今天没有新任务')).toBeVisible()

      const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const tPage = await tCtx.newPage()
      await loginTeacherUI(tPage)
      const qRes = (await (await tPage.request.get(`${BASE}/api/v1/dictations?status=submitted`)).json()) as {
        items: { id: string }[]
      }
      expect(qRes.items.some((p) => p.id === paperId)).toBe(false)

      await ctx.close()
      await tCtx.close()
    } finally {
      await cleanupStudent(request, pupil.id)
    }
  })

  test('Walk 4: returning after 4 days shows wilting without losing leaves; 1 honest reading lesson recovers sprout', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '归来浇水生', ['tb1-g3a'])
    try {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      const page = await ctx.newPage()
      await loginStudentUI(page, pupil.studentNumber, pupil.password)
      await page.locator('[data-sprout-option="sprout2"]').click()
      await page.getByRole('button', { name: /种下草地小芽/ }).click()
      await page.waitForURL(/\/home/)

      const fourDaysAgo = new Date(Date.now() - 4 * 86_400_000).toISOString()
      const batch = ['tb1-g3a-u1-w001', 'tb1-g3a-u1-w002', 'tb1-g3a-u1-w003'].map((wordId) => ({
        id: crypto.randomUUID(),
        wordId,
        unitId: 'tb1-g3a-u1',
        context: 'learn',
        activity: 'S5_spell',
        correct: true,
        hintsUsed: 0,
        answer: 'word',
        responseMs: 1100,
        clientTs: fourDaysAgo,
      }))
      const sCsrf = await csrfOf(page.request)
      const attRes = await page.request.post(`${BASE}/api/v1/me/attempts:batch`, { headers: sCsrf, data: { attempts: batch } })
      expect(attRes.ok()).toBeTruthy()
      execFileSync('psql', [
        PG_URL,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `UPDATE attempts SET server_ts = now() - interval '4 days', client_ts = now() - interval '4 days' WHERE student_id = '${pupil.id}';
         UPDATE leaf_awards SET earned_at = now() - interval '4 days' WHERE student_id = '${pupil.id}';`,
      ])

      await page.goto(`${BASE}/home`, { waitUntil: 'networkidle' })
      await expect(page.locator('.habitat-card')).toHaveAttribute('data-mood', 'wilting')
      await expect(page.getByTestId('habitat-leaves')).toContainText('3 片')
      await expect(page.getByText(/叶片一片都没少/)).toBeVisible()

      // Complete 1 honest reading lesson -> recovers to well AND 自学 shows 点读 completed!
      await page.goto(`${BASE}/read/tb1-g3a-u1?return=%2Fhome`, { waitUntil: 'networkidle' })
      await completeUnitReadAllItems(page)
      await page.waitForURL(/\/home/)
      await expect(page.locator('.habitat-card')).toHaveAttribute('data-mood', 'well')
      await expect(page.getByTestId('habitat-leaves')).toContainText('3 片')

      // Self-study page MUST now show 点读 done for tb1-g3a-u1 (Codex 3)
      await page.getByRole('link', { name: '自学' }).first().click()
      await page.waitForURL(/\/books/)
      await expect(page.locator('[data-unit-id="tb1-g3a-u1"] .pupil-mod-chip.done', { hasText: '点读' })).toBeVisible()

      const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const tPage = await tCtx.newPage()
      await loginTeacherUI(tPage)
      const ovRes = await tPage.request.get(`${BASE}/api/v1/tasks?scope=active`)
      expect(ovRes.ok()).toBeTruthy()
      const ov = (await ovRes.json()) as { inactive?: { studentId: string }[] | string[] }
      const inactiveIds = (ov.inactive ?? []).map((x) => (typeof x === 'string' ? x : x.studentId))
      expect(inactiveIds.includes(pupil.id)).toBe(false)

      await ctx.close()
      await tCtx.close()
    } finally {
      await cleanupStudent(request, pupil.id)
    }
  })

  test('Walk 5: 自学 book switch, UnitHub 再练一遍, and 收集册 6 stages + 换一颗芽 keeping leaves', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '收集册达人', ['tb1-g3a', 'tb1-g3b'])
    try {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      const page = await ctx.newPage()
      await loginStudentUI(page, pupil.studentNumber, pupil.password)
      await page.locator('[data-sprout-option="sprout1"]').click()
      await page.getByRole('button', { name: /种下小陶盆芽/ }).click()
      await page.waitForURL(/\/home/)

      const unitPack = (await (await page.request.get(`${BASE}/content/tb1/tb1-g3a-u1/pack.126133e960.json`)).json()) as {
        words: { id: string; text: string }[]
      }
      const nowIso = new Date().toISOString()
      const sCsrf = await csrfOf(page.request)
      await page.request.post(`${BASE}/api/v1/me/attempts:batch`, {
        headers: sCsrf,
        data: {
          attempts: unitPack.words.map((w) => ({
            id: crypto.randomUUID(),
            wordId: w.id,
            unitId: 'tb1-g3a-u1',
            context: 'learn',
            activity: 'S5_spell',
            correct: true,
            hintsUsed: 0,
            answer: w.text,
            responseMs: 1000,
            clientTs: nowIso,
          })),
        },
      })

      await page.goto(`${BASE}/books`, { waitUntil: 'networkidle' })
      await page.getByRole('tab', { name: '三年级下册' }).click()
      await expect(page.getByText('Unit 1 Spring Meadow')).toBeVisible()
      await page.getByRole('tab', { name: '三年级上册' }).click()
      await page.locator('[data-unit-id="tb1-g3a-u1"]').click()
      await page.waitForURL(/\/books\/tb1-g3a\/units\/tb1-g3a-u1/)
      const retrySpan = page.locator('.unit-hub-mod-card', { hasText: '单词' }).locator('.pupil-note-btn')
      await expect(retrySpan).toHaveText('再练一遍')
      await expect(retrySpan).toHaveClass(/secondary/)

      await page.goto(`${BASE}/collection`, { waitUntil: 'networkidle' })
      await expect(page.getByText('已解锁 1 / 6 个形态')).toBeVisible()
      await page.getByRole('button', { name: /换一颗芽/ }).click()
      await page.getByRole('button', { name: /叶荚小芽/ }).click()
      await expect(page.getByText(new RegExp(`${unitPack.words.length} 片叶子和当前成长阶段都原样保留`))).toBeVisible()

      await page.getByRole('link', { name: '任务', exact: true }).click()
      await page.waitForURL(/\/home/)
      await expect(page.getByTestId('habitat-leaves')).toContainText(`${unitPack.words.length} 片`)
      await expect(page.locator('.habitat-sprout-img')).toHaveAttribute('src', /\/s3-0-well\.webp$/)

      await ctx.close()
    } finally {
      await cleanupStudent(request, pupil.id)
    }
  })

  test('Walk 6 (Offline + 2 pupils on 1 device, Piece C): offline logout blocks cookie restore when sibling opens /home', async ({
    browser,
    request,
  }) => {
    const brotherA = await createTempStudent(request, '离线哥哥', ['tb1-g3a'])
    const brotherB = await createTempStudent(request, '接手弟弟', ['tb1-g3a'])
    try {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      let page = await ctx.newPage()

      // Brother A logs in & picks sprout1
      await loginStudentUI(page, brotherA.studentNumber, brotherA.password)
      await page.locator('[data-sprout-option="sprout1"]').click()
      await page.getByRole('button', { name: /种下小陶盆芽/ }).click()
      await page.waitForURL(/\/home/)
      await expect(page.getByText('离线哥哥', { exact: true }).first()).toBeVisible()

      // Cut the network, then Brother A logs out!
      await ctx.setOffline(true)
      await page.getByRole('button', { name: '退出登录' }).click()
      await page.close()
      page = await ctx.newPage()
      // Only the document can load. Logout remains blocked through the sibling login.
      await ctx.route('**/auth/logout', route => route.abort())
      await ctx.setOffline(false)
      await page.goto(`${BASE}/home`)
      await page.waitForURL(/\/login/)
      await expect(page.getByText('离线哥哥')).toHaveCount(0)

      // Brother B signs in cleanly and sees only his own account
      await loginStudentUI(page, brotherB.studentNumber, brotherB.password)
      await page.locator('[data-sprout-option="sprout3"]').click()
      await page.getByRole('button', { name: /种下叶荚小芽/ }).click()
      await page.waitForURL(/\/home/)
      await expect(page.getByText('接手弟弟', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('离线哥哥')).toHaveCount(0)

      await ctx.close()
    } finally {
      await cleanupStudent(request, brotherA.id)
      await cleanupStudent(request, brotherB.id)
    }
  })

  test('Walk 7 (Offline outbox, Piece B): reading completed offline waits in outbox and auto-syncs to teacher on reconnect', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '断网交点读生', ['tb1-g3a'])
    const csrf = await apiLoginTeacher(request)
    const taskRes = await request.post(`${BASE}/api/v1/tasks`, {
      headers: csrf,
      data: {
        requestId: crypto.randomUUID(),
        studentIds: [pupil.id],
        dueDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
        units: [{ unitId: 'tb1-g3a-u1', modules: ['read'] }],
      },
    })
    expect(taskRes.ok()).toBeTruthy()
    const createdTask = (await taskRes.json()) as { id: string }
    try {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      const page = await ctx.newPage()
      await loginStudentUI(page, pupil.studentNumber, pupil.password)
      await page.locator('[data-sprout-option="sprout2"]').click()
      await page.getByRole('button', { name: /种下草地小芽/ }).click()
      await page.waitForURL(/\/home/)

      // Go offline before the final sentence. Two failed plays unlock silent reading.
      await page.locator(`[data-task-id="${createdTask.id}"] button`, { hasText: '点读' }).click()
      await page.waitForURL(/\/read\/tb1-g3a-u1/)
      const items = page.locator('button[data-read-item]')
      await expect(items.first()).toBeVisible()
      const count = await items.count()
      for (let i = 0; i < count - 1; i++) {
        await items.nth(i).click()
        await expect(items.nth(i)).toHaveAttribute('data-heard', '1')
      }
      await ctx.setOffline(true)
      await items.last().click()
      await expect(items.last()).toHaveAttribute('data-heard', '0')
      await page.getByRole('button', { name: '重试' }).click()
      await page.getByRole('button', { name: '无声读完' }).click()
      await page.getByRole('button', { name: '完成本单元点读' }).click()
      await expect(page.getByText(/已保存在本机，联网后会自动交上/)).toBeVisible()
      await page.getByRole('button', { name: '回到任务' }).click()
      await page.waitForURL(/\/home/)
      // Home displays quiet pending outbox line while offline!
      await expect(page.getByText(/还有 1 份没交上，联网后会自动交/)).toBeVisible()

      await expect(page.locator(`[data-task-id="${createdTask.id}"]`).getByText('点读 · 待交')).toBeVisible()

      // Reconnect -> outbox flushes automatically -> pending notice disappears & server records completion!
      await ctx.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(page.getByText(/还有 1 份没交上/)).toHaveCount(0, { timeout: 10_000 })

      // Confirm on teacher's real TaskDetailPage!
      const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const tPage = await tCtx.newPage()
      await loginTeacherUI(tPage)
      await tPage.goto(`${BASE}/teacher/tasks/${createdTask.id}`, { waitUntil: 'networkidle' })
      await expect(tPage.locator('tbody').getByText(pupil.displayName).first()).toBeVisible()
      await expect(tPage.locator('tbody').getByText('1/1').first()).toBeVisible()

      await ctx.close()
      await tCtx.close()
    } finally {
      await cleanupStudent(request, pupil.id, createdTask.id)
    }
  })
})

type Pupil = Awaited<ReturnType<typeof createTempStudent>>
async function plant(page: Page, pupil: Pupil) {
  await loginStudentUI(page, pupil.studentNumber, pupil.password)
  await page.locator('[data-sprout-option="sprout3"]').click()
  await page.getByRole('button', { name: /种下叶荚小芽/ }).click()
  await page.waitForURL(/\/home/)
}
async function selfPaper(page: Page) {
  await page.goto(`${BASE}/books/tb1-g3a/units/tb1-g3a-u2`)
  await page.locator('.unit-hub-mod-card', { hasText: '听写' }).click()
  await finishPaper(page)
  await expect(page.getByRole('heading', { name: '对照答案自己批改' })).toBeVisible()
}
async function stored(page: Page, sid: string, store = 'outbox') {
  return page.evaluate(({ sid, store }) => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open('vb-pupil-outbox-v1')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const read = open.result.transaction(store).objectStore(store).getAll()
      read.onsuccess = () => resolve(read.result.filter(e => e.studentId === sid).map(e => e.kind))
      open.result.close()
    }
  }), { sid, store })
}
async function assign(request: APIRequestContext, p: Pupil, modules: string[]) {
  const res = await request.post(`${BASE}/api/v1/tasks`, { headers: await apiLoginTeacher(request), data: {
    requestId: crypto.randomUUID(), studentIds: [p.id], units: [{ unitId: 'tb1-g3a-u1', modules }],
  } })
  expect(res.ok()).toBeTruthy()
  return (await res.json()).id as string
}

for (const photo of [false, true]) {
  test(`Expiry at ${photo ? 'photo' : 'self-mark'} hand-in, close immediately, sibling, original pupil`, async ({ browser, request }) => {
    const a = await createTempStudent(request, '云朵甲')
    const b = await createTempStudent(request, '云朵乙')
    const task = photo ? await assign(request, a, ['dictate']) : undefined
    const ctx = await browser.newContext()
    try {
      const first = await ctx.newPage()
      await plant(first, a)
      if (photo) {
        await first.locator(`[data-task-id="${task}"] button`, { hasText: '听写' }).click()
        await finishPaper(first)
        await addPhoto(first)
      } else {
        await selfPaper(first)
        await first.locator('[aria-label="第 1 题自查"] button').first().click()
      }
      const url = first.url()
      execFileSync('psql', [PG_URL, '-v', 'ON_ERROR_STOP=1', '-c',
        `UPDATE sessions SET expires_at=now() WHERE user_type='student' AND user_id='${a.id}'`])
      const endpoint = photo ? '**/submit' : '**/check'
      const expired = first.waitForResponse(endpoint)
      await first.getByRole('button', { name: photo ? /提交给老师/ : /完成自查/ }).click()
      expect((await expired).status()).toBe(401)
      await first.close()
      const next = await ctx.newPage()
      await plant(next, b)
      expect(await stored(next, a.id)).toContain(photo ? 'dictation_photos' : 'dictation_check')
      expect(await stored(next, a.id, 'drafts')).toContain(photo ? 'photos' : 'check')
      await expect(next.getByText(/份没交上/)).toHaveCount(0)
      await next.getByRole('button', { name: '退出登录' }).click()
      const accepted = next.waitForResponse(endpoint)
      await loginStudentUI(next, a.studentNumber, a.password, true)
      expect((await accepted).status()).toBe(200)
      await expect.poll(() => stored(next, a.id)).toEqual([])
      expect(await stored(next, a.id, 'drafts')).toEqual([])
      await next.goto(url)
      await expect(next.getByRole('heading', { name: photo ? '已交给老师' : '听写结果' })).toBeVisible()
      if (!photo) await expect(next.getByText(/拼写\s*12\s*\/\s*13/)).toBeVisible()
    } finally {
      await ctx.close()
      await cleanupStudent(request, a.id, task)
      await cleanupStudent(request, b.id)
    }
  })
}

test('Concurrent self-marks retain first paper and tell the offline pupil', async ({ browser, request }) => {
  const a = await createTempStudent(request, '纸船甲')
  const tablet = await browser.newContext()
  const phone = await browser.newContext()
  try {
    const first = await tablet.newPage()
    await plant(first, a)
    await selfPaper(first)
    const second = await phone.newPage()
    await loginStudentUI(second, a.studentNumber, a.password, true)
    await selfPaper(second)
    await tablet.setOffline(true)
    await first.locator('[aria-label="第 1 题自查"] button').first().click()
    await first.getByRole('button', { name: /完成自查/ }).click()
    await expect(first.getByRole('heading', { name: '已保存在本机' })).toBeVisible()
    await first.close()
    await second.getByRole('button', { name: /完成自查/ }).click()
    await expect(second.getByRole('heading', { name: '听写结果' })).toBeVisible()
    await tablet.setOffline(false)
    const reopened = await tablet.newPage()
    await reopened.goto(BASE + '/home')
    await expect(reopened.getByText('这份已经交过了，用的是先交的那份')).toBeVisible()
    expect(await stored(reopened, a.id)).toEqual(['notice'])
    await expect(reopened.getByTestId('habitat-leaves')).toHaveText('0 片')
  } finally {
    await tablet.close()
    await phone.close()
    await cleanupStudent(request, a.id)
  }
})

test('Storage commit abort and offline self-check warn, then deliver from memory', async ({ page, request }) => {
  const a = await createTempStudent(request, '纸船乙')
  try {
    await plant(page, a)
    await selfPaper(page)
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (...args) {
        const result = put.apply(this, args)
        this.transaction.abort()
        return result
      }
      Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') }
    })
    await page.context().setOffline(true)
    await page.locator('[aria-label="第 1 题自查"] button').first().click()
    await expect(page.getByText('这台设备存不下，联网交上后再离开')).toBeVisible()
    await page.getByRole('button', { name: /完成自查/ }).click()
    await expect(page.getByRole('heading', { name: '已保存在本机' })).toHaveCount(0)
    const accepted = page.waitForResponse('**/check')
    await page.context().setOffline(false)
    expect((await accepted).status()).toBe(200)
    await page.reload()
    await expect(page.getByText(/拼写\s*12\s*\/\s*13/)).toBeVisible()
  } finally { await cleanupStudent(request, a.id) }
})

test('Same tablet, delayed sign-out response cannot sign out the next pupil', async ({ page, request }) => {
  const a = await createTempStudent(request, '晴天甲')
  const b = await createTempStudent(request, '晴天乙')
  try {
    await plant(page, a)
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    await page.route('**/auth/logout', async route => {
      const response = await route.fetch()
      await held
      await route.fulfill({ response })
    })
    const late = page.waitForResponse('**/auth/logout')
    await page.getByRole('button', { name: '退出登录' }).click()
    await page.waitForURL(/\/login/)
    await page.locator('input[autocomplete="username"]').fill(b.studentNumber)
    await page.locator('input[type="password"]').fill(b.password)
    await page.getByRole('button', { name: '登录' }).click()
    await page.waitForURL(/\/start/)
    release()
    await late
    await page.reload()
    await expect(page.locator('[data-sprout-option="sprout3"]')).toBeVisible()
  } finally {
    await cleanupStudent(request, a.id)
    await cleanupStudent(request, b.id)
  }
})

test('Separate rounds resume on another device and offline answers stay with the first pupil', async ({ browser, request }) => {
  const a = await createTempStudent(request, '微风甲')
  const b = await createTempStudent(request, '微风乙')
  const first = await browser.newContext()
  const second = await browser.newContext()
  let task: string | undefined
  try {
    const one = await first.newPage()
    await plant(one, a)
    await one.evaluate(() => localStorage.setItem('vb.dev', '1'))
    await one.goto(BASE + '/unit/tb1-g3a-u1')
    await one.getByRole('button', { name: '原型：跳转' }).click()
    const saved = one.waitForResponse(r => r.url().endsWith('/progress') && r.request().postDataJSON()?.position?.stepIndex > 1)
    await one.locator('ol li button').filter({ hasText: '单元小测' }).first().click()
    expect((await saved).ok()).toBe(true)
    await expect(one.locator('[data-stage="UQ"]')).toBeVisible()
    task = await assign(request, a, ['read', 'learn'])
    const two = await second.newPage()
    await loginStudentUI(two, a.studentNumber, a.password, true)
    await two.evaluate(() => localStorage.setItem('vb.dev', '1'))
    await two.locator(`[data-task-id="${task}"] button`, { hasText: '点读' }).click()
    const heard = two.waitForResponse('**/progress')
    await two.locator('[data-read-item]').first().click()
    expect((await heard).ok()).toBe(true)
    await two.goto(BASE + '/home')
    await two.locator(`[data-task-id="${task}"] button`, { hasText: '单词' }).click()
    await two.getByRole('button', { name: '原型：跳转' }).click()
    const answer = two.locator('[data-stage="S5"] [data-qa-type]')
    await two.locator('ol li button').filter({ hasText: /拼写 ·/ }).first().click()
    await expect(answer).toBeVisible()
    await one.reload()
    await expect(one.locator('[data-stage="UQ"]')).toBeVisible()
    await one.goto(BASE + '/read/tb1-g3a-u1?task=' + task)
    await expect(one.locator('[data-read-item]').first()).toHaveAttribute('data-heard', '1')
    await one.goto(BASE + '/read/tb1-g3a-u1')
    await expect(one.locator('[data-read-item]').first()).toHaveAttribute('data-heard', '0')
    await second.setOffline(true)
    await two.keyboard.type((await answer.getAttribute('data-qa-type'))!)
    await two.keyboard.press('Enter')
    await expect(two.locator('[data-stage="S5"] [data-qa-next]')).toBeVisible()
    await two.close()
    await second.setOffline(false)
    const back = await second.newPage()
    await second.route('**/attempts:batch', route => route.abort())
    await back.goto(BASE + '/home')
    await back.getByRole('button', { name: '退出登录' }).click()
    await plant(back, b)
    expect(await stored(back, a.id)).toContain('attempt')
    expect(await stored(back, b.id)).toEqual([])
    await second.unroute('**/attempts:batch')
    await back.getByRole('button', { name: '退出登录' }).click()
    const delivered = back.waitForResponse('**/attempts:batch')
    await loginStudentUI(back, a.studentNumber, a.password, true)
    expect((await delivered).ok()).toBe(true)
    await expect.poll(() => stored(back, a.id)).toEqual([])
  } finally {
    await first.close()
    await second.close()
    await cleanupStudent(request, a.id, task)
    await cleanupStudent(request, b.id)
  }
})

test('Upgrade from 7dd7b57 keeps waiting receipts and migrates each only once', async ({ browser, request }) => {
  const pupil = await createTempStudent(request, '小河甲')
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const key = 'vb.readings.pending.' + pupil.id
  try {
    const page = await ctx.newPage()
    const old = process.env.E2E_OLD_BUNDLE
    if (old) {
      await page.route('**/*', async route => {
        const req = route.request()
        const path = new URL(req.url()).pathname
        if (!req.isNavigationRequest() && !path.startsWith('/assets/')) return route.continue()
        const response = await request.get(old + (req.isNavigationRequest() ? '/index.html' : path))
        await route.fulfill({ response })
      })
    }
    await plant(page, pupil)
    if (old) {
      await page.goto(BASE + '/read/tb1-g3a-u1')
      await page.getByRole('button', { name: '进入花园' }).click()
      const submit = page.getByRole('button', { name: '完成本单元点读' })
      await expect(submit).toBeVisible()
      await ctx.setOffline(true)
      await submit.click()
    } else {
      const receipt = { id: crypto.randomUUID(), unitId: 'tb1-g3a-u1', clientTs: new Date().toISOString() }
      await page.evaluate(({ key, receipt }) => localStorage.setItem(key, JSON.stringify([receipt])), { key, receipt })
    }
    await expect.poll(() => page.evaluate(k => localStorage.getItem(k), key)).toBeTruthy()
    const id = await page.evaluate(k => JSON.parse(localStorage.getItem(k)!)[0].id, key)
    await page.close()
    await ctx.setOffline(false)
    const upgraded = await ctx.newPage()
    const seen: string[] = []
    upgraded.on('request', r => { if (r.url().endsWith('/me/readings')) seen.push(r.postDataJSON().id) })
    await upgraded.goto(BASE + '/home', { waitUntil: 'networkidle' })
    await expect.poll(() => stored(upgraded, pupil.id)).toEqual([])
    expect(await upgraded.evaluate(k => localStorage.getItem(k), key)).toBeNull()
    await upgraded.reload({ waitUntil: 'networkidle' })
    expect(seen).toEqual([id])
  } finally {
    await ctx.close()
    await cleanupStudent(request, pupil.id)
  }
})

test('Scanned reader: final offline sentence, close, sibling and return', async ({ browser, request }) => {
  const a = await createTempStudent(request, '纸页甲')
  const b = await createTempStudent(request, '纸页乙')
  const task = await assign(request, a, ['read'])
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  try {
    const page = await ctx.newPage()
    await plant(page, a)
    // The local demo has no scans. Alias just the book id to open the scan renderer
    // on a blank synthetic page. All progress still goes through the real server.
    const alias = 'pep-test-g3a'
    await ctx.route('**/api/v1/me/home', async route => {
      const res = await route.fetch()
      await route.fulfill({ response: res, body: (await res.text()).replaceAll('tb1-g3a', alias) })
    })
    await ctx.route('**/api/v1/me/units/pep-test-g3a-u1/progress', route =>
      route.continue({ url: route.request().url().replace(alias, 'tb1-g3a') }))
    const home = await (await page.request.get(BASE + '/api/v1/me/home')).json()
    const title = home.units.find((u: { unitId: string }) => u.unitId === 'tb1-g3a-u1').unitTitle
    await ctx.route('**/preview/pep-test-g3a/**', async route => {
      const url = route.request().url()
      if (url.endsWith('.mp3')) return route.abort()
      if (url.endsWith('.svg')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="240"/>' })
      if (url.endsWith('/index.json')) return route.fulfill({ json: { schemaVersion: 1, manifest: 'reader.000000000000.json' } })
      await route.fulfill({ json: {
        schemaVersion: 1, coordinateSystem: 'normalized-top-left-xywh', book: { title: '试读' },
        pages: { 1: { image: 'assets/blank.svg', width: 200, height: 240, printedPage: 1 } },
        units: [{ id: 'u1', title, words: [], sections: [{ id: 's', title: '练习', sentences: [{
          id: 'line', text: 'Rain drums on my kettle.', zh: '雨落在水壶上。', pdfPage: 1,
          audio: 'assets/failed.mp3', boxes: [[0.1, 0.2, 0.8, 0.2]], targets: [], semanticChunks: [],
        }] }] }],
      } })
    })
    await page.goto(BASE + '/books/' + alias + '/preview?unit=' + alias + '-u1&task=' + task)
    const line = page.locator('[data-sentence-id="line"]')
    await expect(line).toBeVisible()
    await ctx.setOffline(true)
    await line.click()
    await page.getByRole('button', { name: '重试' }).first().click()
    await page.getByRole('button', { name: '无声读完' }).click()
    await page.close()
    await ctx.setOffline(false)
    await ctx.unroute('**/api/v1/me/home')
    const sibling = await ctx.newPage()
    await ctx.route('**/auth/me', route => route.fulfill({ status: 401, json: { code: 'unauthorized' } }))
    await plant(sibling, b)
    await ctx.unroute('**/auth/me')
    await expect(sibling.getByText(/份没交上/)).toHaveCount(0)
    await sibling.getByRole('button', { name: '退出登录' }).click()
    const sent = sibling.waitForResponse('**/progress')
    await loginStudentUI(sibling, a.studentNumber, a.password, true)
    expect((await sent).ok()).toBe(true)
    const detail = await (await request.get(BASE + '/api/v1/tasks/' + task)).json()
    expect(detail.recipients[0].items[0].done).toBe(1)
  } finally {
    await ctx.close()
    await cleanupStudent(request, a.id, task)
    await cleanupStudent(request, b.id)
  }
})

test('A late success cannot delete a newer waiting paper or its draft', async ({ browser, request }) => {
  const pupil = await createTempStudent(request, '纸船丙')
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  try {
    const older = await ctx.newPage()
    await plant(older, pupil)
    await selfPaper(older)
    const newer = await ctx.newPage()
    await newer.goto(older.url())
    const first = newer.locator('[aria-label="第 1 题自查"] button').first()
    await expect(first).toBeVisible()
    let committed!: () => void
    const onServer = new Promise<void>(resolve => { committed = resolve })
    await older.route('**/check', async route => {
      const response = await route.fetch()
      committed()
      await held
      await route.fulfill({ response })
    })
    await older.getByRole('button', { name: /完成自查/ }).click()
    await onServer
    await newer.route('**/check', r => r.abort())
    await first.click()
    await newer.getByRole('button', { name: /完成自查/ }).click()
    await expect(newer.getByRole('heading', { name: '已保存在本机' })).toBeVisible()
    release()
    await expect(older.getByRole('heading', { name: '听写结果' })).toBeVisible()
    expect(await stored(newer, pupil.id)).toEqual(['dictation_check'])
    expect(await stored(newer, pupil.id, 'drafts')).toEqual(['check'])
  } finally {
    release()
    await ctx.close()
    await cleanupStudent(request, pupil.id)
  }
})
