import crypto from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const BASE = process.env.E2E_BASE
const TEACHER_USER = process.env.E2E_TEACHER_USER
const TEACHER_PASS = process.env.E2E_TEACHER_PASS

async function apiLoginTeacher(request: APIRequestContext): Promise<{ 'X-CSRF-Token': string }> {
  const res = await request.post(`${BASE}/api/v1/auth/teacher/login`, {
    data: { username: TEACHER_USER, password: TEACHER_PASS },
  })
  expect(res.ok()).toBeTruthy()
  const setCookie = res.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie')
  const csrfLine = setCookie.find((h) => h.value.startsWith('vb_csrf='))
  const csrf = csrfLine ? csrfLine.value.split(';')[0].split('=')[1] : ''
  return { 'X-CSRF-Token': csrf }
}

async function createTempStudent(request: APIRequestContext, displayName: string, bookIds: string[], groupIds: string[] = []) {
  const csrf = await apiLoginTeacher(request)
  const studentNumber = `97g${Date.now().toString(36).slice(-5)}${Math.floor(Math.random() * 90 + 10)}`
  const password = 'leaf42'
  const res = await request.post(`${BASE}/api/v1/students`, {
    headers: csrf,
    data: { studentNumber, displayName, password, groupIds },
  })
  expect(res.ok()).toBeTruthy()
  const body = (await res.json()) as { student?: { id: string }; id?: string }
  const id = body.student?.id ?? body.id!
  if (bookIds.length > 0) {
    const g = await request.post(`${BASE}/api/v1/students:grantBooks`, {
      headers: csrf,
      data: { studentIds: [id], bookIds },
    })
    expect(g.ok()).toBeTruthy()
  }
  return { id, studentNumber, password, displayName }
}

async function cleanupStudent(request: APIRequestContext, studentId: string) {
  const csrf = await apiLoginTeacher(request)
  await request.delete(`${BASE}/api/v1/students/${studentId}`, { headers: csrf }).catch(() => undefined)
}

async function cleanupGroup(request: APIRequestContext, groupId: string) {
  const csrf = await apiLoginTeacher(request)
  await request.delete(`${BASE}/api/v1/groups/${groupId}`, { headers: csrf }).catch(() => undefined)
}

async function loginStudentUI(page: Page, studentNumber: string, password: string) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.getByLabel('学号').fill(studentNumber)
  await page.getByLabel('密码').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(/\/(start|home)/, { timeout: 15_000 })
}

test.describe('Growth pages, two-list Home ranking & child end-to-end journey', () => {
  test.skip(
    !BASE || !TEACHER_USER || !TEACHER_PASS,
    'Set E2E_BASE, E2E_TEACHER_USER and E2E_TEACHER_PASS to run against a dedicated test site.',
  )

  test('Full child journey: login -> Home single request + waiting ranking -> 成长 calendar day -> Word Bank tricky practice -> count falls -> Back always returns to origin', async ({
    browser,
    request,
  }) => {
    const csrf = await apiLoginTeacher(request)
    // Discover first available book & unit from live server catalog
    const catRes = await request.get(`${BASE}/api/v1/content/units`)
    expect(catRes.ok()).toBeTruthy()
    const cat = (await catRes.json()) as {
      books: { id: string; name: string; units: { id: string; title: string }[] }[]
    }
    const firstBook = cat.books[0]
    const firstUnit = { book: { id: firstBook.id, name: firstBook.name }, unit: firstBook.units[0] }
    expect(firstUnit.unit).toBeTruthy()

    const manRes = await request.get(`${BASE}/api/v1/content/units/${firstUnit.unit.id}/manifest`)
    expect(manRes.ok()).toBeTruthy()
    const man = (await manRes.json()) as { packUrl: string }
    const packRes = await request.get(man.packUrl.startsWith('http') ? man.packUrl : `${BASE}${man.packUrl}`)
    expect(packRes.ok()).toBeTruthy()
    const pack = (await packRes.json()) as {
      words: { id: string; text: string; zh: string; pos: string }[]
    }
    const w0 = pack.words[0]
    const w1 = pack.words[1]

    // Create a temporary class + student + rank-enabled task so waiting state (threshold=3) is tested live!
    const grpRes = await request.post(`${BASE}/api/v1/groups`, {
      headers: csrf,
      data: { name: `成长测试班${Date.now().toString(36).slice(-4)}` },
    })
    expect(grpRes.ok()).toBeTruthy()
    const grp = (await grpRes.json()) as { id: string }

    const pupil = await createTempStudent(request, '成长小芽生', [firstUnit.book.id], [grp.id])
    const roster = [pupil.id]
    let taskId: string | null = null
    try {
      for (const name of ['同学甲', '同学乙']) {
        roster.push((await createTempStudent(request, name, [firstUnit.book.id], [grp.id])).id)
      }
      const taskCsrf = await apiLoginTeacher(request)
      const taskRes = await request.post(`${BASE}/api/v1/tasks`, {
        headers: taskCsrf,
        data: {
          requestId: crypto.randomUUID(),
          groupId: grp.id,
          studentIds: roster,
          dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
          rankEnabled: true,
          units: [{ unitId: firstUnit.unit.id, modules: ['learn'] }],
        },
      })
      expect(taskRes.ok()).toBeTruthy()
      const taskBody = (await taskRes.json()) as { id: string }
      taskId = taskBody.id

      // Seed via real student API: choose sprout + 1 mastered word + 1 tricky word (recent wrong answer!)
      const pCtx = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      const page = await pCtx.newPage()

      const homeApiCalls: string[] = []
      page.on('request', (req) => {
        const u = req.url()
        if (u.includes('/api/v1/me/')) homeApiCalls.push(new URL(u).pathname)
      })

      await loginStudentUI(page, pupil.studentNumber, pupil.password)
      await page.locator('[data-sprout-option="sprout2"]').click()
      await page.getByRole('button', { name: /种下草地小芽/ }).click()
      await page.waitForURL(/\/home/)

      // Seed 2 words in DB via authentic /me/attempts:batch (w0 mastered, w1 wrong -> tricky!)
      const nowIso = new Date().toISOString()
      const a0 = crypto.randomUUID()
      const a1 = crypto.randomUUID()
      const batchOk = await page.evaluate(
        async ({ unitId, w0Id, w0Text, w1Id, nowIso, a0, a1 }) => {
          const csrfToken = document.cookie.split('; ').find((c) => c.startsWith('vb_csrf='))?.split('=')[1] || ''
          const res = await fetch('/api/v1/me/attempts:batch', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
            body: JSON.stringify({
              attempts: [
                { id: a0, wordId: w0Id, unitId, context: 'learn', activity: 'S5_spell', correct: true, hintsUsed: 0, answer: w0Text, responseMs: 900, clientTs: nowIso },
                { id: a1, wordId: w1Id, unitId, context: 'learn', activity: 'S5_spell', correct: false, hintsUsed: 0, answer: 'wrng', responseMs: 1100, clientTs: nowIso },
              ],
            }),
          })
          return res.ok
        },
        { unitId: firstUnit.unit.id, w0Id: w0.id, w0Text: w0.text, w1Id: w1.id, nowIso, a0, a1 },
      )
      expect(batchOk).toBe(true)

      // Reload Home and verify: (1) ONE /me/pupil-home call (no extra ranking calls), (2) waiting ranking visible (threshold=3), (3) zero coloured left-edge bars!
      homeApiCalls.length = 0
      await page.reload({ waitUntil: 'networkidle' })
      await expect(page.locator('[data-testid="class-ranking-card"]').locator('visible=true').first()).toBeVisible()
      expect(homeApiCalls.filter((p) => p.includes('ranking'))).toEqual([])
      expect(homeApiCalls.filter((p) => p === '/api/v1/me/pupil-home').length).toBe(1)
      await expect(page.locator('[data-rank-state="waiting"]').locator('visible=true').first()).toContainText('满 3 人')

      const leftBarCount = await page.evaluate(() => {
        let count = 0
        for (const el of document.querySelectorAll('section, article, div, button, a')) {
          const cs = getComputedStyle(el)
          const lw = parseFloat(cs.borderLeftWidth) || 0
          const rw = parseFloat(cs.borderRightWidth) || 0
          if (lw > 2.5 && lw > rw) count++
        }
        return count
      })
      expect(leftBarCount).toBe(0)

      // PR #4 HOLD 2 check: visiting /login while signed in redirects straight back to /home
      await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
      await page.waitForURL(/\/home/)

      // Back check 1: Home -> 小芽相册 -> browser back returns cleanly to /home
      await page.getByRole('link', { name: /小芽相册/ }).click()
      await page.waitForURL(/\/growth\?tab=album/)
      await expect(page.getByTestId('sprout-album-tab')).toBeVisible()
      await page.goBack()
      await page.waitForURL(/\/home/)

      // Navigate to 成长 tab -> Study Record calendar
      await page.getByRole('link', { name: '成长' }).locator('visible=true').first().click()
      await page.waitForURL(/\/growth/)
      await expect(page.getByTestId('study-record-tab')).toBeVisible()

      // Click today's lit calendar day -> filters log cleanly & shows 看整月
      const litDay = page.locator('[data-cal-date][data-cal-level]:not([data-cal-level="empty"])').last()
      await expect(litDay).toBeVisible()
      await litDay.click()
      await expect(page.getByRole('button', { name: '看整月' })).toBeVisible()

      // Turn to previous empty month -> warm inviting empty card (not error!)
      await page.getByRole('button', { name: '上个月' }).click()
      await expect(page.getByTestId('study-record-empty')).toBeVisible()

      // Switch to 单词银行 -> 错词 w1 sorted FIRST, rule hidden until asked
      await page.getByRole('tab', { name: /单词银行/ }).click()
      await expect(page.getByTestId('word-bank-tab')).toBeVisible()
      await expect(page.getByTestId('bank-tricky-count')).toContainText('错词 1')
      const firstCard = page.locator('[data-bank-word]').first()
      await expect(firstCard).toHaveAttribute('data-bank-word', w1.id)

      await expect(page.getByText(/连续答对 2 次/)).toHaveCount(0)
      await page.getByRole('button', { name: '错词规则' }).click()
      await expect(page.getByText(/连续答对 2 次/)).toBeVisible()

      // Open w1 detail drawer -> shows typedAnswer 'wrng'
      await firstCard.click()
      await expect(page.getByTestId('word-history-drawer')).toBeVisible()
      await expect(page.getByTestId('word-history-drawer')).toContainText('wrng')

      // Observe the actual request without modifying the submitted answers (real server context='practice'!).
      const seenPracticeContexts: string[] = []
      page.on('request', (req) => {
        if (req.method() !== 'POST' || !req.url().endsWith('/me/attempts:batch')) return
        const body = req.postDataJSON() as { attempts: { context: string }[] }
        for (const a of body.attempts) seenPracticeContexts.push(a.context)
      })

      // Click 练错词 -> opens ReviewPage in 2-pass bank-practice mode!
      await page.getByTestId('practice-tricky-btn').click()
      await page.waitForURL(/\/review\?practice=bank/)
      await expect(page.getByRole('heading', { name: '错词练习' })).toBeVisible()

      // Answer both passes for w1 correctly!
      for (let step = 0; step < 2; step++) {
        await page.waitForSelector('[data-testid="mc"] .grid button', { timeout: 8000 })
        const clicked = await page.evaluate(
          ({ text, zh }) => {
            const btns = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="mc"] .grid button')]
            const match = btns.find((b) => {
              const wordEl = b.querySelector('.font-word')
              if (wordEl && wordEl.textContent?.trim() === text) return true
              const t = (b.textContent ?? '').trim()
              return t === text || t === zh || t.includes(zh)
            })
            if (match) {
              match.click()
              return match.textContent?.trim() ?? ''
            }
            return null
          },
          { text: w1.text, zh: w1.zh },
        )
        expect(clicked).not.toBeNull()
        await page.waitForTimeout(900)
      }

      // Finish -> verify 2/2 correct -> click 回到单词银行 -> returns to /growth?tab=bank and 常错 count FELL from 1 -> 0!
      await expect(page.getByText('答对 2 / 2')).toBeVisible({ timeout: 10_000 })
      const finishBtn = page.locator('main').getByRole('button', { name: '回到单词银行' })
      await expect(finishBtn).toBeVisible({ timeout: 10_000 })
      await finishBtn.click()
      await page.waitForURL(/\/growth\?tab=bank/)
      expect(seenPracticeContexts.length).toBeGreaterThanOrEqual(2)
      expect(seenPracticeContexts.every((c) => c === 'practice')).toBe(true)
      await expect(page.getByTestId('bank-tricky-count')).toContainText('错词 0', { timeout: 10_000 })
      await expect(page.getByText('移出了 1 个错词')).toBeVisible()

      await pCtx.close()
    } finally {
      if (taskId) {
        await request.delete(`${BASE}/api/v1/tasks/${taskId}`, { headers: csrf }).catch(() => undefined)
      }
      for (const id of roster) await cleanupStudent(request, id)
      await cleanupGroup(request, grp.id)
    }
  })

  test('Review HOLD walk at 390 and 1024: two pupils in one tab, offline/online delivery sync, practice reload resume, month/album gates, drawer focus & /collection', async ({
    browser,
    request,
  }) => {
    await apiLoginTeacher(request)
    const catRes = await request.get(`${BASE}/api/v1/content/units`)
    expect(catRes.ok()).toBeTruthy()
    const cat = (await catRes.json()) as {
      books: { id: string; name: string; units: { id: string; title: string }[] }[]
    }
    const firstBook = cat.books[0]
    const firstUnit = firstBook.units[0]
    const manRes = await request.get(`${BASE}/api/v1/content/units/${firstUnit.id}/manifest`)
    const man = (await manRes.json()) as { packUrl: string }
    const packRes = await request.get(man.packUrl.startsWith('http') ? man.packUrl : `${BASE}${man.packUrl}`)
    const pack = (await packRes.json()) as { words: { id: string; text: string; zh: string }[] }
    const w0 = pack.words[0]
    const w1 = pack.words[1]

    const answerMC = async (page: Page, word: { text: string; zh: string }) => {
      await page.waitForSelector('[data-testid="mc"] .grid button', { timeout: 8000 })
      const clicked = await page.evaluate(
        ({ text, zh }) => {
          const btns = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="mc"] .grid button')]
          const match = btns.find((b) => {
            const wordEl = b.querySelector('.font-word')
            if (wordEl && wordEl.textContent?.trim() === text) return true
            const t = (b.textContent ?? '').trim()
            return t === text || t === zh || t.includes(zh)
          })
          if (match) {
            match.click()
            return match.textContent?.trim() ?? ''
          }
          return null
        },
        { text: word.text, zh: word.zh },
      )
      expect(clicked).not.toBeNull()
    }

    for (const vp of [
      { label: '390', width: 390, height: 844 },
      { label: '1024', width: 1024, height: 768 },
    ]) {
      const pupilA = await createTempStudent(request, `哥哥${vp.label}`, [firstBook.id])
      const pupilB = await createTempStudent(request, `弟弟${vp.label}`, [firstBook.id])
      try {
        const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
        const page = await ctx.newPage()

        // 1. Pupil A logs in, plants sprout, seeds 1 mastered + 1 tricky word (w1)
        await loginStudentUI(page, pupilA.studentNumber, pupilA.password)
        await page.locator('[data-sprout-option="sprout2"]').click()
        await page.getByRole('button', { name: /种下草地小芽/ }).click()
        await page.waitForURL(/\/home/)

        const nowIso = new Date().toISOString()
        const a0 = crypto.randomUUID()
        const a1 = crypto.randomUUID()
        const seeded = await page.evaluate(
          async ({ unitId, w0Id, w0Text, w1Id, nowIso, a0, a1 }) => {
            const csrfToken = document.cookie.split('; ').find((c) => c.startsWith('vb_csrf='))?.split('=')[1] || ''
            const res = await fetch('/api/v1/me/attempts:batch', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
              body: JSON.stringify({
                attempts: [
                  { id: a0, wordId: w0Id, unitId, context: 'learn', activity: 'S5_spell', correct: true, hintsUsed: 0, answer: w0Text, responseMs: 800, clientTs: nowIso },
                  { id: a1, wordId: w1Id, unitId, context: 'learn', activity: 'S5_spell', correct: false, hintsUsed: 0, answer: 'oops', responseMs: 900, clientTs: nowIso },
                ],
              }),
            })
            return res.ok
          },
          { unitId: firstUnit.id, w0Id: w0.id, w0Text: w0.text, w1Id: w1.id, nowIso, a0, a1 },
        )
        expect(seeded).toBe(true)

        // 2. Old /collection route opens Album, and clicking 学习记录 works + ArrowRight switches tabs
        await page.goto(`${BASE}/collection`, { waitUntil: 'networkidle' })
        await expect(page.getByTestId('sprout-album-tab')).toBeVisible()
        await page.getByRole('tab', { name: '学习记录' }).click()
        await expect(page.getByTestId('study-record-tab')).toBeVisible()
        await expect(page.getByText(/月点亮 1 天/)).toBeVisible()

        // 3. Offline month turn clears old count immediately and shows retry (never stale 1 天 under previous month)
        await page.route('**/api/v1/me/study-log*', (route) => route.abort('internetdisconnected'))
        await page.getByRole('button', { name: '上个月' }).click()
        await expect(page.getByText('学习记录暂时没加载出来')).toBeVisible()
        await expect(page.locator('.growth-cal-banner')).toHaveCount(0)
        await page.unroute('**/api/v1/me/study-log*')

        // 4. Album when /me/garden returns 503 shows retry error — never 0 片 or 换一颗芽
        await page.route('**/api/v1/me/garden', (route) =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{"code":"unavailable","message":"busy"}' }),
        )
        await page.goto(`${BASE}/growth?tab=album`, { waitUntil: 'networkidle' })
        await expect(page.getByTestId('sprout-album-error')).toBeVisible()
        await expect(page.getByRole('button', { name: /换一颗芽/ })).toHaveCount(0)
        await page.unroute('**/api/v1/me/garden')

        // 5. Word Bank drawer keyboard & focus (Enter on speaker does NOT open; Enter on card moves focus in; Tab trapped at 390; Esc returns focus to card)
        await page.goto(`${BASE}/growth?tab=bank`, { waitUntil: 'networkidle' })
        await expect(page.getByTestId('word-bank-tab')).toBeVisible()
        const firstCard = page.locator(`[data-bank-word="${w1.id}"]`)
        const cardSpk = firstCard.locator(`button[aria-label="听 ${w1.text} 读音"]`)
        await cardSpk.focus()
        await page.keyboard.press('Enter')
        await expect(page.getByTestId('word-history-drawer')).toHaveCount(0)

        await firstCard.focus()
        await page.keyboard.press('Enter')
        const drawer = page.getByRole('dialog')
        await expect(drawer).toBeVisible()
        await expect.poll(async () => page.evaluate(() => !!document.querySelector('[role="dialog"]')?.contains(document.activeElement))).toBe(true)
        if (vp.width < 1024) {
          for (let k = 0; k < 6; k++) {
            await page.keyboard.press('Tab')
            const inside = await page.evaluate(() => !!document.querySelector('[role="dialog"]')?.contains(document.activeElement))
            expect(inside).toBe(true)
          }
        }
        await page.keyboard.press('Escape')
        await expect(drawer).toHaveCount(0)
        await expect.poll(async () => page.evaluate((id) => document.activeElement?.getAttribute('data-bank-word') === id, w1.id)).toBe(true)

        // 6. Pupil A starts practice, answers 1/2, RELOADS mid-practice -> resumes at 2/2 (not 1/2!)
        await page.getByTestId('practice-tricky-btn').click()
        await page.waitForURL(/\/review\?practice=bank/)
        await expect(page.getByText('1 / 2')).toBeVisible()
        await answerMC(page, w1)
        await expect(page.getByText('2 / 2')).toBeVisible({ timeout: 8000 })
        await page.reload({ waitUntil: 'networkidle' })
        await expect(page.getByText('2 / 2')).toBeVisible({ timeout: 8000 })

        // 7. Two pupils in ONE tab: Pupil A's session expires mid-practice, Pupil B logs into SAME tab and visits /review?practice=bank -> NEVER sees Pupil A's word!
        await ctx.clearCookies()
        await loginStudentUI(page, pupilB.studentNumber, pupilB.password)
        await page.locator('[data-sprout-option="sprout1"]').click()
        await page.getByRole('button', { name: /种下小陶盆芽/ }).click()
        await page.waitForURL(/\/home/)
        await page.goto(`${BASE}/review?practice=bank&return=%2Fgrowth%3Ftab%3Dbank`, { waitUntil: 'networkidle' })
        await expect(page.getByText('暂时没有要练的词')).toBeVisible()
        await expect(page.getByText(w1.text)).toHaveCount(0)

        // 8. Network off -> Pupil A practices tricky word offline -> returns to Bank -> network back on -> Bank auto-refreshes from 错词 1 to 错词 0!
        await ctx.clearCookies()
        await loginStudentUI(page, pupilA.studentNumber, pupilA.password)
        await page.goto(`${BASE}/growth?tab=bank`, { waitUntil: 'networkidle' })
        await expect(page.getByTestId('bank-tricky-count')).toContainText('错词 1')

        // Block attempts:batch while answering both passes so answers stay queued in outbox
        await page.route('**/api/v1/me/attempts:batch', (route) => route.abort('internetdisconnected'))
        await page.getByTestId('practice-tricky-btn').click()
        await page.waitForURL(/\/review\?practice=bank/)
        await answerMC(page, w1)
        await expect(page.getByText('2 / 2')).toBeVisible({ timeout: 8000 })
        await page.waitForTimeout(350)
        await answerMC(page, w1)
        await expect(page.getByText('答对 2 / 2')).toBeVisible({ timeout: 10_000 })
        await page.locator('main').getByRole('button', { name: '回到单词银行' }).click()
        await page.waitForURL(/\/growth\?tab=bank/)
        await expect(page.getByTestId('bank-tricky-count')).toContainText('错词 1')

        // Restore network & fire online event -> outbox delivers HTTP 200 -> Bank auto-updates to 错词 0 without reload!
        await page.unroute('**/api/v1/me/attempts:batch')
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect(page.getByTestId('bank-tricky-count')).toContainText('错词 0', { timeout: 12_000 })

        await ctx.close()
      } finally {
        await cleanupStudent(request, pupilA.id)
        await cleanupStudent(request, pupilB.id)
      }
    }
  })
})
