import { expect, test, type Page } from '@playwright/test'

/**
 * Five teacher walks + new-teacher onboarding + 150-pupil/40-task scale performance check
 * against the redesigned 4-tab teacher workspace (学情, 布置任务, 教材, 学生).
 */
const BASE = process.env.E2E_BASE!
const TEACHER_USER = process.env.E2E_TEACHER_USER!
const TEACHER_PASS = process.env.E2E_TEACHER_PASS!
const EMPTY_USER = process.env.E2E_EMPTY_TEACHER_USER!
const SCALE_USER = process.env.E2E_SCALE_TEACHER_USER!

async function loginTeacher(page: Page, username: string) {
  await page.goto(`${BASE}/teacher/login`, { waitUntil: 'networkidle' })
  await page.locator('input[autocomplete="username"], input[name="username"], input').first().fill(username)
  await page.locator('input[type="password"]').fill(TEACHER_PASS)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL(/\/teacher\/data/, { timeout: 10_000 })
}

test.describe('Teacher 4-tab redesign walks', () => {
  test.skip(
    !BASE || !TEACHER_USER || !TEACHER_PASS,
    'Set E2E_BASE, E2E_TEACHER_USER and E2E_TEACHER_PASS for a dedicated teacher test environment.',
  )

  test('Walk 1: see who has not begun and inspect 按单词 grid', async ({ page }) => {
    await loginTeacher(page, TEACHER_USER)
    await expect(page.getByRole('heading', { name: '学情' })).toBeVisible()
    // Open the first task detail card
    await page.getByRole('link', { name: /详情/ }).first().click()
    await page.waitForURL(/\/teacher\/tasks\//)
    await page.getByRole('button', { name: /需关注/ }).click()
    await expect(page.locator('tbody').getByText('未开始').first()).toBeVisible()
    // Switch to 按单词 view
    await page.getByRole('tab', { name: '按单词' }).click()
    await expect(page.getByText('已掌握').first()).toBeVisible()
  })

  test('Walk 2: give Unit 3 with three modules to a class under 20 seconds', async ({ page }) => {
    await loginTeacher(page, TEACHER_USER)
    const start = Date.now()
    await page.getByRole('link', { name: '布置任务' }).first().click()
    await page.waitForURL(/\/teacher\/assign/)
    await expect(page.getByRole('heading', { name: '布置任务' })).toBeVisible()

    // Select 三(2) 晴空班 and Unit 3 Sunny Days
    await page.getByRole('radio', { name: /三\(2\) 晴空班/ }).click()
    await page.getByRole('checkbox', { name: /Unit 3 Sunny Days/ }).click()
    // All 3 modules (点读, 单词, 听写) are pre-checked; publish directly
    await page.getByRole('button', { name: /发布给三\(2\) 晴空班/ }).click()
    // If a prior run in this database already published the exact same task within 24h (Gate 3),
    // the server returns 409 duplicate_task and offers 另发一份新任务; click it to confirm second task.
    const dupBtn = page.getByRole('button', { name: '另发一份新任务' })
    const landed = await Promise.race([
      page.waitForURL(/\/teacher\/tasks\/.+\?created=1/, { timeout: 10_000 }).then(() => 'created'),
      dupBtn.waitFor({ state: 'visible', timeout: 10_000 }).then(() => 'dup'),
    ])
    if (landed === 'dup') {
      await dupBtn.click()
      await page.waitForURL(/\/teacher\/tasks\/.+\?created=1/, { timeout: 10_000 })
    }
    const elapsedMs = Date.now() - start
    expect(elapsedMs).toBeLessThan(20_000)
    await expect(page.getByText('任务已发布')).toBeVisible()
  })

  test('Walk 3: mark a dictation photo from 学情 marking queue drawer', async ({ page }) => {
    await loginTeacher(page, TEACHER_USER)
    const reviewBtn = page.getByRole('button', { name: /听写待复核/ })
    await expect(reviewBtn).toBeVisible()
    await reviewBtn.click()
    // Opens global marking queue drawer
    await expect(page.getByRole('dialog', { name: '听写批改队列' })).toBeVisible()
    await page.getByRole('dialog', { name: '听写批改队列' }).getByRole('link', { name: '去复核' }).first().click()
    await page.waitForURL(/\/teacher\/dictation\/review\//)

    // Mark every pending word select cleanly and publish
    const selects = page.locator('select[data-pending]')
    const count = await selects.count()
    for (let i = 0; i < count; i++) {
      await selects.nth(0).selectOption('correct')
    }
    const publishBtn = page.getByRole('button', { name: /发布复核结果|发布/ }).first()
    if (await publishBtn.isEnabled()) {
      await publishBtn.click()
      const confirm = page.getByRole('button', { name: /确认发布|发布/ }).last()
      if (await confirm.isVisible()) await confirm.click()
    }
    await expect(page.getByRole('link', { name: /返回学情/ })).toBeVisible()
  })

  test('Walk 4: give one pupil a second book on 学生', async ({ page }) => {
    await loginTeacher(page, TEACHER_USER)
    await page.getByRole('link', { name: '学生' }).first().click()
    await page.waitForURL(/\/teacher\/students/)
    await expect(page.getByRole('heading', { name: '学生' })).toBeVisible()

    // Select 三(1) 芽芽班 so students have only 三年级上册 initially
    await page.getByRole('button', { name: /三\(1\) 芽芽班/ }).click()
    const switchBtn = page.locator('button[role="switch"][aria-label*="三年级下册"]:visible').first()
    if (!(await switchBtn.isVisible())) {
      await page.getByRole('button', { name: /管理/ }).first().click()
    }
    await expect(switchBtn).toBeVisible()
    const before = await switchBtn.getAttribute('aria-checked')
    await switchBtn.click()
    if (before === 'true') {
      // Turning a book OFF always goes through the unified source-aware preview modal
      const dialog = page.getByRole('dialog', { name: /收回/ })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: '确认收回' }).click()
    }
    await expect(switchBtn).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true')
  })

  test('Walk 5: view and save a parent report card', async ({ page }) => {
    await loginTeacher(page, TEACHER_USER)
    await page.getByRole('link', { name: /报告/ }).first().click()
    await page.waitForURL(/\/teacher\/reports\//)
    await expect(page.getByRole('heading', { name: '分享学情报告' })).toBeVisible()

    // Child name shown by default (隐藏姓名 unchecked)
    const anon = page.getByLabel('隐藏姓名')
    await expect(anon).not.toBeChecked()

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: /保存家长长图/ }).click()
    const dl = await downloadPromise
    expect(dl.suggestedFilename()).toMatch(/\.png$/)
  })

  test('New teacher with 0 classes sees clear first step', async ({ page }) => {
    test.skip(!EMPTY_USER, 'Set E2E_EMPTY_TEACHER_USER for the empty classroom.')
    await loginTeacher(page, EMPTY_USER)
    await expect(page.getByText('先添加你的第一批学生')).toBeVisible()
    await expect(page.getByRole('button', { name: '添加学生' })).toBeVisible()
  })

  test('Scale check: 150 pupils and 40 tasks loads first page under 1 second', async ({ page }) => {
    test.skip(!SCALE_USER, 'Set E2E_SCALE_TEACHER_USER for the scale classroom.')
    await loginTeacher(page, SCALE_USER)
    await expect(page.getByText(/项任务/).first()).toBeVisible()
    // Measure fresh reload of /teacher/data until the 40-task list is painted
    const t0 = Date.now()
    await page.goto(`${BASE}/teacher/data`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.body.innerText.includes('40 项任务'))
    const loadMs = Date.now() - t0
    expect(loadMs).toBeLessThan(1000)
    await expect(page.getByRole('heading', { name: '学情' })).toBeVisible()
  })

  test('Two tabs with two accounts: switching account in Tab 2 clears Tab 1 and never shows Account A data', async ({ context }) => {
    test.skip(!EMPTY_USER, 'Set E2E_EMPTY_TEACHER_USER for the empty classroom.')
    const tab1 = await context.newPage()
    const tab2 = await context.newPage()
    await loginTeacher(tab1, TEACHER_USER)
    await expect(tab1.getByText('林老师').filter({ visible: true }).first()).toBeVisible()
    await tab1.getByRole('link', { name: '学生' }).first().click()
    await tab1.waitForURL(/\/teacher\/students/)
    await expect(tab1.getByText('三(1) 芽芽班').first()).toBeVisible()

    // In Tab 2, switch from the populated classroom to the empty classroom
    await tab2.goto(`${BASE}/teacher/data`, { waitUntil: 'networkidle' })
    await tab2.getByRole('button', { name: '退出' }).filter({ visible: true }).first().click()
    await tab2.waitForURL(/\/teacher\/login/)
    // Tab 1 must immediately leave Students page and redirect to /teacher/login
    await tab1.waitForURL(/\/teacher\/login/, { timeout: 5_000 })

    // Sign in to the empty classroom in Tab 2
    await loginTeacher(tab2, EMPTY_USER)
    await expect(tab2.getByText('新老师').filter({ visible: true }).first()).toBeVisible()
    await tab1.waitForURL(/\/teacher\/data/, { timeout: 5_000 })
    await expect(tab1.getByText('新老师').filter({ visible: true }).first()).toBeVisible()
    await expect(tab1.getByText('先添加你的第一批学生')).toBeVisible()
    expect(await tab1.getByText('三(1) 芽芽班').count()).toBe(0)
    await tab1.close()
    await tab2.close()
  })

  test('Gate 1 cross-role: student login in Tab 2 immediately logs out Tab 1 teacher view', async ({ context }) => {
    test.skip(!process.env.E2E_PUPIL_USER || !process.env.E2E_PUPIL_PASS, 'Set E2E_PUPIL_USER and E2E_PUPIL_PASS for the cross-role walk.')
    const teacherTab = await context.newPage()
    const studentTab = await context.newPage()
    await loginTeacher(teacherTab, TEACHER_USER)
    await teacherTab.getByRole('link', { name: '学生' }).first().click()
    await teacherTab.waitForURL(/\/teacher\/students/)
    await expect(teacherTab.getByText('三(1) 芽芽班').first()).toBeVisible()

    // Student signs in on Tab 2 via /login (same cookie jar!)
    await studentTab.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
    await studentTab.locator('input').first().fill(process.env.E2E_PUPIL_USER!)
    await studentTab.locator('input[type="password"]').fill(process.env.E2E_PUPIL_PASS!)
    await studentTab.locator('button[type="submit"]').click()
    await studentTab.waitForURL(/\/(start|home)/, { timeout: 10_000 })

    // Teacher Tab 1 must immediately clear teacher cache and leave /teacher/students to /teacher/login!
    await teacherTab.waitForURL(/\/teacher\/login/, { timeout: 5_000 })
    expect(await teacherTab.getByText('三(1) 芽芽班').count()).toBe(0)
    await teacherTab.close()
    await studentTab.close()
  })
})
