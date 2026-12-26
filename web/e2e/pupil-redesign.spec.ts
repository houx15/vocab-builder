import { execFileSync } from 'node:child_process'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Pupil redesign E2E walks against the redesigned 2-tab pupil workspace (任务, 自学):
 * - 5 core child walks verifying teacher pages after each walk
 * - Offline (`context.setOffline`) & two-pupil-on-one-device walks covering Pieces A–E & Walk notes
 */
const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:18492'
const PG_URL = process.env.E2E_PG_URL ?? 'postgres://garden@127.0.0.1:55492/postgres?sslmode=disable'
const TEACHER_USER = process.env.E2E_TEACHER_USER ?? 'lin-demo'
const TEACHER_PASS = process.env.E2E_TEACHER_PASS ?? 'GardenRoom42'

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
  }
  await page.getByRole('button', { name: '完成本单元点读' }).click()
  await page.getByRole('button', { name: /回到任务|返回单元/ }).click()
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
      await expect(page.getByText('老师今天没有布置新任务')).toBeVisible()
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
      const firstBtn = phonePage.locator(`[data-task-id="${createdTask.id}"] .pupil-note-btn`)
      await expect(firstBtn).toBeVisible()
      const box = await firstBtn.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.y + box!.height).toBeLessThan(780)

      // 2. Complete 点读 via real UnitReadPage UI: clicking early is refused; hearing all items completes it!
      await phonePage.locator(`[data-task-id="${createdTask.id}"] button`, { hasText: '点读' }).click()
      await phonePage.waitForURL(/\/read\/tb1-g3a-u1/)
      await phonePage.getByRole('button', { name: /完成点读/ }).click()
      await expect(phonePage.getByText(/还有 .* 句没听完/)).toBeVisible()
      await completeUnitReadAllItems(phonePage)
      await phonePage.waitForURL(/\/home/)
      await expect(phonePage.locator(`[data-task-id="${createdTask.id}"] .pupil-mod-chip.done`, { hasText: '点读' })).toBeVisible()

      // 3. Complete 单词 (S5_spell + unit_quiz for every word in tb1-g3a-u1)
      const unitPack = (await (await phonePage.request.get(`${BASE}/content/tb1/tb1-g3a-u1/pack.126133e960.json`)).json()) as {
        words: { id: string; text: string }[]
      }
      const nowIso = new Date().toISOString()
      const attempts = unitPack.words.flatMap((w) => [
        { id: crypto.randomUUID(), wordId: w.id, unitId: 'tb1-g3a-u1', context: 'learn', activity: 'S5_spell', correct: true, hintsUsed: 0, answer: w.text, responseMs: 1200, clientTs: nowIso },
        { id: crypto.randomUUID(), wordId: w.id, unitId: 'tb1-g3a-u1', context: 'unit_quiz', activity: 'MC_word_meaning', correct: true, hintsUsed: 0, answer: w.text, responseMs: 900, clientTs: nowIso },
      ])
      const sCsrf = await csrfOf(phonePage.request)
      const attRes = await phonePage.request.post(`${BASE}/api/v1/me/attempts:batch`, { headers: sCsrf, data: { attempts } })
      expect(attRes.ok()).toBeTruthy()

      // 4. Hand in 听写 photo
      const dictList = (await (await phonePage.request.get(`${BASE}/api/v1/me/dictations`)).json()) as {
        items: { id: string; status: string }[]
      }
      const paper = dictList.items[0]
      expect(paper).toBeTruthy()
      const jpegB64 = await makeTestJpegB64(phonePage)
      const subRes = await phonePage.request.post(`${BASE}/api/v1/me/dictations/${paper.id}/submit`, {
        headers: sCsrf,
        data: { photos: [jpegB64] },
      })
      expect(subRes.ok(), `submit failed: ${subRes.status()} ${await subRes.text()}`).toBeTruthy()

      // 5. Reload /home: completed task sits inside folded "已完成 1 项"; expanding shows all 3 chips green!
      await phonePage.goto(`${BASE}/home`, { waitUntil: 'networkidle' })
      await expect(phonePage.getByText('已完成 1 项')).toBeVisible()
      await phonePage.getByText('已完成 1 项').click()
      const card = phonePage.locator(`[data-task-id="${createdTask.id}"]`)
      await expect(card.locator('.pupil-mod-chip.done', { hasText: '点读' })).toBeVisible()
      await expect(card.locator('.pupil-mod-chip.done', { hasText: '单词' })).toBeVisible()
      await expect(card.locator('.pupil-mod-chip.done', { hasText: '听写 · 已交卷' })).toBeVisible()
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
      await page.waitForTimeout(200)
      await page.reload({ waitUntil: 'networkidle' })
      // Marked wrong item MUST survive reload via IndexedDB draft!
      await expect(page.locator('[aria-label="第 1 题自查"] button', { hasText: '拼写错' })).toBeVisible()

      // Submit selfCheck via UI -> wait for published result, then check home leaves & teacher queue
      const paperId = dictUrl.split('/dictation/')[1].split('?')[0]
      await page.getByRole('button', { name: /完成自查并收叶子/ }).click()
      await expect(page.getByRole('heading', { name: '听写结果' })).toBeVisible({ timeout: 8000 })
      await expect(page.getByText(/拼写\s*12\s*\/\s*13/)).toBeVisible()
      await page.goto(`${BASE}/home`, { waitUntil: 'networkidle' })
      await expect(page.getByTestId('habitat-leaves')).toContainText('12 片')
      await expect(page.getByText('老师今天没有布置新任务')).toBeVisible()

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

      await page.getByRole('link', { name: /返回任务/ }).click()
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
      const page = await ctx.newPage()

      // Brother A logs in & picks sprout1
      await loginStudentUI(page, brotherA.studentNumber, brotherA.password)
      await page.locator('[data-sprout-option="sprout1"]').click()
      await page.getByRole('button', { name: /种下小陶盆芽/ }).click()
      await page.waitForURL(/\/home/)
      await expect(page.getByText('离线哥哥', { exact: true }).first()).toBeVisible()

      // Cut the network, then Brother A logs out!
      await ctx.setOffline(true)
      await page.getByRole('button', { name: '退出登录' }).click()
      await page.waitForURL(/\/login/, { timeout: 10_000 })

      // Reconnect network -> Brother B opens bookmarked /home directly on the SAME tablet
      await ctx.setOffline(false)
      await page.goto(`${BASE}/home`, { waitUntil: 'networkidle' })
      // MUST redirect to /login and NEVER paint Brother A!
      await page.waitForURL(/\/login/, { timeout: 10_000 })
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

      // Open 点读, hear all items, THEN go offline before tapping 完成本单元点读!
      await page.locator(`[data-task-id="${createdTask.id}"] button`, { hasText: '点读' }).click()
      await page.waitForURL(/\/read\/tb1-g3a-u1/)
      const items = page.locator('button[data-read-item]')
      await expect(items.first()).toBeVisible()
      const count = await items.count()
      for (let i = 0; i < count; i++) await items.nth(i).click()

      await ctx.setOffline(true)
      await page.getByRole('button', { name: '完成本单元点读' }).click()
      await expect(page.getByText(/已保存在本机，联网后会自动交上/)).toBeVisible()
      await page.getByRole('button', { name: '回到任务' }).click()
      await page.waitForURL(/\/home/)
      // Home displays quiet pending outbox line while offline!
      await expect(page.getByText(/还有 1 份没交上，联网后会自动交/)).toBeVisible()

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
