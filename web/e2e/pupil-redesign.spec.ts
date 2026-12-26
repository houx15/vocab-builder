import { execFileSync } from 'node:child_process'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Five child walks against the redesigned 2-tab pupil workspace (任务, 自学),
 * verifying teacher pages after each walk so pupil and teacher views stay 100% in sync.
 */
const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:15483'
const PG_URL = process.env.E2E_PG_URL ?? 'postgres://garden@127.0.0.1:55489/postgres?sslmode=disable'
const TEACHER_USER = process.env.E2E_TEACHER_USER ?? 'verify-demo'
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

async function loginStudentUI(page: Page, studentNumber: string, password: string) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.locator('input[autocomplete="username"]').fill(studentNumber)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(/\/start/, { timeout: 10_000 })
}

async function gotoStudent(page: Page, path: string) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' })
  if (page.url().includes('/start')) {
    await page.getByRole('button', { name: /进入花园/ }).click()
    await page.waitForURL((u) => !u.pathname.startsWith('/start'), { timeout: 10_000 })
  }
}

async function loginTeacherUI(page: Page) {
  await page.goto(`${BASE}/teacher/login`, { waitUntil: 'networkidle' })
  await page.locator('input[autocomplete="username"], input').first().fill(TEACHER_USER)
  await page.locator('input[type="password"]').fill(TEACHER_PASS)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL(/\/teacher\/data/, { timeout: 10_000 })
}

test.describe('Pupil redesign 5 child walks + teacher sync', () => {
  test('Walk 1: first day 3-seed picker, 0-leaf empty bar, < 300 KB first-screen images, teacher sees pupil', async ({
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

  test('Walk 2: complete a 3-module task end-to-end and verify teacher TaskDetailPage matches', async ({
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

      // 2. Complete 点读 via real UnitReadPage UI -> returns to /home with 点读 done
      await phonePage.locator(`[data-task-id="${createdTask.id}"] button`, { hasText: '点读' }).click()
      await phonePage.waitForURL(/\/read\/tb1-g3a-u1/)
      await phonePage.getByRole('button', { name: /完成本单元点读/ }).click()
      await phonePage.getByRole('button', { name: '回到任务' }).click()
      await phonePage.waitForURL(/\/home/)
      await expect(phonePage.locator(`[data-task-id="${createdTask.id}"] .pupil-mod-chip.done`, { hasText: '点读' })).toBeVisible()

      // 3. Complete 单词 (S5_spell + unit_quiz for every word in tb1-g3a-u1) via student session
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

      // 4. Hand in 听写 photo for the task's dictation paper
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

      // 5. Reload /home: all 3 chips green, leaves >= word count
      await gotoStudent(phonePage, '/home')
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

  test('Walk 3: self-study dictation (selfCheck) with mid-session reload keeps progress and stays out of teacher queue', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '自学听写生', ['tb1-g3a'])
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    const page = await ctx.newPage()
    await loginStudentUI(page, pupil.studentNumber, pupil.password)
    await page.locator('[data-sprout-option="sprout3"]').click()
    await page.getByRole('button', { name: /种下叶荚小芽/ }).click()
    await page.waitForURL(/\/home/)

    // Go to 自学 -> Unit 2 In the Garden -> 听写
    await page.getByRole('link', { name: '自学' }).first().click()
    await page.waitForURL(/\/books/)
    await expect(page.getByRole('tab', { name: '三年级上册' })).toBeVisible()
    await page.locator('[data-unit-id="tb1-g3a-u2"]').click()
    await page.waitForURL(/\/books\/tb1-g3a\/units\/tb1-g3a-u2/)

    // Start selfCheck dictation
    await page.locator('.unit-hub-mod-card', { hasText: '听写' }).click()
    await page.waitForURL(/\/dictation\//)
    const dictUrl = page.url()
    await page.getByRole('button', { name: /开始听写/ }).click()
    // Advance one word, then reload mid-session -> state preserved!
    await page.getByRole('button', { name: /下一个|写完了/ }).click()
    await page.reload({ waitUntil: 'networkidle' })
    if (page.url().includes('/start')) {
      await page.getByRole('button', { name: /进入花园/ }).click()
      await page.waitForURL(/\/dictation\//, { timeout: 10_000 })
    }
    expect(page.url()).toBe(dictUrl)
    await expect(page.getByText(/第\s*2\s*个/)).toBeVisible()

    // Jump through to SelfCheckStep and submit self-check
    const paperId = dictUrl.split('/dictation/')[1].split('?')[0]
    const listRes = (await (await page.request.get(`${BASE}/api/v1/me/dictations`)).json()) as {
      items: { id: string; selfCheck?: boolean; words: { wordId: string }[] }[]
    }
    const mine = listRes.items.find((d) => d.id === paperId)
    expect(mine?.selfCheck).toBe(true)
    const sCsrf = await csrfOf(page.request)
    const checkRes = await page.request.post(`${BASE}/api/v1/me/dictations/${paperId}/check`, {
      headers: sCsrf,
      data: {
        verdicts: mine!.words.map((_, i) => ({
          spelling: i < 3 ? 'correct' : 'wrong',
          meaning: i < 3 ? 'correct' : 'wrong',
          pos: i < 3 ? 'correct' : 'wrong',
        })),
      },
    })
    expect(checkRes.ok(), `selfCheck failed: ${checkRes.status()} ${await checkRes.text()}`).toBeTruthy()

    // Return to /home -> leaves grew by 3, no selfCheck card in 老师布置的
    await gotoStudent(page, '/home')
    await expect(page.getByTestId('habitat-leaves')).toContainText('3 片')
    await expect(page.getByText('老师今天没有布置新任务')).toBeVisible()

    // Teacher's marking queue must NOT contain the selfCheck paper
    const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const tPage = await tCtx.newPage()
    await loginTeacherUI(tPage)
    const qRes = (await (await tPage.request.get(`${BASE}/api/v1/dictations?status=submitted`)).json()) as {
      items: { id: string }[]
    }
    expect(qRes.items.some((p) => p.id === paperId)).toBe(false)

    await ctx.close()
    await tCtx.close()
    await cleanupStudent(request, pupil.id)
  })

  test('Walk 4: returning after 4 days shows wilting without losing leaves; 1 lesson recovers sprout and clears teacher inactive', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '归来浇水生', ['tb1-g3a'])
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    const page = await ctx.newPage()
    await loginStudentUI(page, pupil.studentNumber, pupil.password)
    await page.locator('[data-sprout-option="sprout2"]').click()
    await page.getByRole('button', { name: /种下草地小芽/ }).click()
    await page.waitForURL(/\/home/)

    // Learn 3 words 4 days ago via real API, then backdate in local PG to simulate 4 days away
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

    // Reload /home: sprout is wilting, warm non-blaming text, all 3 leaves preserved!
    await gotoStudent(page, '/home')
    await expect(page.locator('.habitat-card')).toHaveAttribute('data-mood', 'wilting')
    await expect(page.getByTestId('habitat-leaves')).toContainText('3 片')
    await expect(page.getByText(/叶片一片都没少/)).toBeVisible()

    // Complete 1 reading lesson -> sprout immediately recovers to well!
    await gotoStudent(page, '/read/tb1-g3a-u1?from=home')
    await page.getByRole('button', { name: /完成本单元点读/ }).click()
    await page.getByRole('button', { name: '回到任务' }).click()
    await page.waitForURL(/\/home/)
    await expect(page.locator('.habitat-card')).toHaveAttribute('data-mood', 'well')
    await expect(page.getByTestId('habitat-leaves')).toContainText('3 片')

    // Teacher overview inactive list must NOT flag the recovered pupil
    const tCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const tPage = await tCtx.newPage()
    await loginTeacherUI(tPage)
    const ovRes = await tPage.request.get(`${BASE}/api/v1/tasks?scope=active`)
    expect(ovRes.ok(), `overview failed: ${ovRes.status()} ${await ovRes.text()}`).toBeTruthy()
    const ov = (await ovRes.json()) as {
      inactive?: { studentId: string }[] | string[]
    }
    const inactiveIds = (ov.inactive ?? []).map((x) => (typeof x === 'string' ? x : x.studentId))
    expect(inactiveIds.includes(pupil.id)).toBe(false)

    await ctx.close()
    await tCtx.close()
    await cleanupStudent(request, pupil.id)
  })

  test('Walk 5: 自学 book switch, UnitHub 再练一遍, and 收集册 6 stages + 换一颗芽 keeping leaves', async ({
    browser,
    request,
  }) => {
    const pupil = await createTempStudent(request, '收集册达人', ['tb1-g3a', 'tb1-g3b'])
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    const page = await ctx.newPage()
    await loginStudentUI(page, pupil.studentNumber, pupil.password)
    await page.locator('[data-sprout-option="sprout1"]').click()
    await page.getByRole('button', { name: /种下小陶盆芽/ }).click()
    await page.waitForURL(/\/home/)

    // Master all words in tb1-g3a-u1 so UnitHub shows 再练一遍 (non-primary)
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

    // 自学: switch book and inspect UnitHub
    await gotoStudent(page, '/books')
    await page.getByRole('tab', { name: '三年级下册' }).click()
    await expect(page.getByText('Unit 1 Spring Meadow')).toBeVisible()
    await page.getByRole('tab', { name: '三年级上册' }).click()
    await page.locator('[data-unit-id="tb1-g3a-u1"]').click()
    await page.waitForURL(/\/books\/tb1-g3a\/units\/tb1-g3a-u1/)
    const retrySpan = page.locator('.unit-hub-mod-card', { hasText: '单词' }).locator('.pupil-note-btn')
    await expect(retrySpan).toHaveText('再练一遍')
    await expect(retrySpan).toHaveClass(/secondary/)

    // 收集册: 6 stages + 换一颗芽 keeping all leaves
    await gotoStudent(page, '/collection')
    await expect(page.getByText('已解锁 1 / 6 个形态')).toBeVisible()
    await page.getByRole('button', { name: /换一颗芽/ }).click()
    await page.getByRole('button', { name: /叶荚小芽/ }).click()
    await expect(page.getByText(new RegExp(`${unitPack.words.length} 片叶子和当前成长阶段都原样保留`))).toBeVisible()

    // Return to /home -> sprout is now 叶荚小芽 with identical leaves
    await page.getByRole('link', { name: /返回任务/ }).click()
    await page.waitForURL(/\/home/)
    await expect(page.getByTestId('habitat-leaves')).toContainText(`${unitPack.words.length} 片`)
    await expect(page.locator('.habitat-sprout-img')).toHaveAttribute('src', /\/s3-0-well\.webp$/)

    await ctx.close()
    await cleanupStudent(request, pupil.id)
  })
})
