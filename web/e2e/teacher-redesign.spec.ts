import { expect, test, type Page } from '@playwright/test'

/**
 * Five teacher walks + new-teacher onboarding + 150-pupil/40-task scale performance check
 * against the redesigned 4-tab teacher workspace (学情, 布置任务, 教材, 学生).
 */
const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:15483'

async function loginTeacher(page: Page, username: string, password = 'GardenRoom42') {
  await page.goto(`${BASE}/teacher/login`, { waitUntil: 'networkidle' })
  await page.locator('input[autocomplete="username"], input[name="username"], input').first().fill(username)
  await page.locator('input[type="password"]').fill(password)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL(/\/teacher\/data/, { timeout: 10_000 })
}

test.describe('Teacher 4-tab redesign walks', () => {
  test('Walk 1: see who has not begun', async ({ page }) => {
    await loginTeacher(page, 'verify-demo')
    await expect(page.getByRole('heading', { name: '学情' })).toBeVisible()
    // Open the first task detail card
    await page.getByRole('link', { name: /详情/ }).first().click()
    await page.waitForURL(/\/teacher\/tasks\//)
    await page.getByRole('button', { name: /需关注/ }).click()
    await expect(page.locator('tbody').getByText('未开始').first()).toBeVisible()
  })

  test('Walk 2: give Unit 3 with three modules to a class under 20 seconds', async ({ page }) => {
    await loginTeacher(page, 'verify-demo')
    const start = Date.now()
    await page.getByRole('link', { name: '布置任务' }).first().click()
    await page.waitForURL(/\/teacher\/assign/)
    await expect(page.getByRole('heading', { name: '布置任务' })).toBeVisible()

    // Select 三(2) 晴空班 and Unit 3 Sunny Days
    await page.getByRole('radio', { name: /三\(2\) 晴空班/ }).click()
    await page.getByRole('checkbox', { name: /Unit 3 Sunny Days/ }).click()
    // All 3 modules (点读, 单词, 听写) are pre-checked; publish directly
    await page.getByRole('button', { name: /发布给三\(2\) 晴空班/ }).click()
    await page.waitForURL(/\/teacher\/tasks\/.+\?created=1/, { timeout: 10_000 })
    const elapsedMs = Date.now() - start
    expect(elapsedMs).toBeLessThan(20_000)
    await expect(page.getByText('任务已发布')).toBeVisible()
  })

  test('Walk 3: mark a dictation photo from 学情', async ({ page }) => {
    await loginTeacher(page, 'verify-demo')
    const reviewBtn = page.getByRole('button', { name: /听写待复核/ })
    await expect(reviewBtn).toBeVisible()
    await reviewBtn.click()
    await page.waitForURL(/\/teacher\/tasks\//)
    await page.getByRole('link', { name: '去复核' }).first().click()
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
    await loginTeacher(page, 'verify-demo')
    await page.getByRole('link', { name: '学生' }).first().click()
    await page.waitForURL(/\/teacher\/students/)
    await expect(page.getByRole('heading', { name: '学生' })).toBeVisible()

    // Select 三(1) 芽芽班 so students have only 三年级上册 initially
    await page.getByRole('button', { name: /三\(1\) 芽芽班/ }).click()
    const switchBtn = page.locator('button[role="switch"][aria-label*="三年级下册"]').first()
    await expect(switchBtn).toBeVisible()
    const before = await switchBtn.getAttribute('aria-checked')
    await switchBtn.click()
    await expect(switchBtn).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true')
  })

  test('Walk 5: view and save a parent report card', async ({ page }) => {
    await loginTeacher(page, 'verify-demo')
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
    await loginTeacher(page, 'empty-demo')
    await expect(page.getByText('先添加你的第一批学生')).toBeVisible()
    await expect(page.getByRole('button', { name: '添加学生' })).toBeVisible()
  })

  test('Scale check: 150 pupils and 40 tasks loads first page under 1 second', async ({ page }) => {
    await loginTeacher(page, 'scale-demo')
    // Measure fresh reload of /teacher/data
    const t0 = Date.now()
    await page.goto(`${BASE}/teacher/data`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: '学情' })).toBeVisible()
    await expect(page.getByText(/项任务/).first()).toBeVisible()
    const loadMs = Date.now() - t0
    expect(loadMs).toBeLessThan(1000)
  })
})
