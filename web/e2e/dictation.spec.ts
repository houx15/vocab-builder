import { expect, test, type Page } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, studentLogin, teacherApi, unlock, TEACHER_PASS, TEACHER_USER } from './helpers'

/**
 * 听写 LAYOUT ROUND (docs/dictation-design.md §10 step 2): the student goes through start →
 * listening (pause / resume / 再听一遍 / auto-advance / 下一个 / resume after reload) → photos →
 * grading → result, and the teacher sees the 听写 page, the assign dialog with a recommended list
 * per student, and the review page. Mock data; nothing is saved on the server yet.
 */

const SHOTS = process.env.E2E_SHOTS ?? ''
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }

test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(async () => {
  await stopApi()
})

/** A photo-like JPEG drawn in the page (lined paper with handwriting-ish text). */
async function samplePhoto(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 1200
    c.height = 1600
    const g = c.getContext('2d')!
    g.fillStyle = '#fdfdf8'
    g.fillRect(0, 0, c.width, c.height)
    g.strokeStyle = '#9ab'
    for (let y = 120; y < 1600; y += 70) { g.beginPath(); g.moveTo(40, y); g.lineTo(1160, y); g.stroke() }
    g.fillStyle = '#23407a'
    g.font = '44px serif'
    for (let i = 0; i < 12; i++) g.fillText(`${i + 1}.  word${i}   n.   词语`, 70, 110 + i * 70)
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]
  })
  return Buffer.from(b64, 'base64')
}

test('student: 听写 from start to result', async ({ page, request }, info) => {
  const teacher = await teacherApi(request)
  const studentNumber = `e2e-dict-${info.project.name}-${Date.now() % 100000}`
  await teacher.post('/students', { studentNumber, displayName: '听写小朋友', password: 'pass1' })
  await studentLogin(page, studentNumber, 'pass1')

  const card = page.getByRole('link', { name: /听写 · 12 个词/ })
  await expect(card).toContainText('未开始')
  await shot(page, `${info.project.name}-1-home`)
  await card.click()

  // start screen: instructions, sample sheet, print link; start enables once audio is loaded
  await expect(page.getByRole('heading', { name: '准备好纸和笔' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('img', { name: '听写纸的写法示例' }).locator('.sheet-box')).toHaveCount(6)
  await expect(page.getByRole('link', { name: /打印听写纸/ })).toHaveAttribute('href', '/dictation/sheet?n=12')
  const start = page.getByRole('button', { name: '开始听写' })
  await expect(start).toBeEnabled({ timeout: 20_000 })
  await shot(page, `${info.project.name}-2-start`)
  await start.click()

  // listening: only the count, the wave and the controls — no word on screen
  const count = page.locator('.dictation-count')
  await expect(count).toContainText('第 1 个')
  await expect(count).toContainText('共 12 个')
  await expect(page.getByRole('status').filter({ hasText: '仔细听' })).toBeVisible()
  // writing hint: an empty template row for this line, in the order 英文 中文 词性, never the word
  const hint = page.getByRole('img', { name: '写在第 1 格：上面英文，下面中文和词性' })
  await expect(hint).toHaveText(/^1\s*英文\s*中文\s*词性$/)
  await shot(page, `${info.project.name}-3-listen`)

  // pause / resume
  await page.getByRole('button', { name: '暂停' }).click()
  await expect(page.getByText('暂停了')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(count).toContainText('第 1 个')
  await page.getByRole('button', { name: '继续' }).click()
  await expect(page.getByText('仔细听…')).toBeVisible()

  // fast pace, then the word moves on by itself after reading + 6 s
  await page.getByRole('group', { name: '速度' }).getByRole('button', { name: '快' }).click()
  await expect(page.getByText('写下来')).toBeVisible({ timeout: 15_000 })
  await expect(count).toContainText('第 2 个', { timeout: 10_000 })

  // 再听一遍 keeps the number; 下一个 skips ahead
  await page.getByRole('button', { name: '再听一遍' }).click()
  await expect(count).toContainText('第 2 个')
  await page.getByRole('button', { name: '下一个' }).click()
  await expect(count).toContainText('第 3 个')

  // a reload resumes at the same word
  await page.reload()
  await unlock(page) // a full load goes through the audio-unlock screen, which returns here
  await expect(page.locator('.dictation-count')).toContainText('第 3 个', { timeout: 15_000 })

  for (let n = 3; n <= 12; n++) await page.getByRole('button', { name: '下一个' }).click()

  // photos
  await expect(page.getByRole('heading', { name: /拍下你的听写纸/ })).toBeVisible()
  const submit = page.getByRole('button', { name: /交给老师|先拍照/ })
  await expect(submit).toBeDisabled()
  const photo = await samplePhoto(page)
  await page.locator('input[type=file][multiple]').setInputFiles([
    { name: 'p1.jpg', mimeType: 'image/jpeg', buffer: photo },
    { name: 'p2.jpg', mimeType: 'image/jpeg', buffer: photo },
  ])
  await expect(page.getByRole('img', { name: '第 2 张照片' })).toBeVisible()
  await page.getByRole('button', { name: '删除第 2 张' }).click()
  await expect(page.getByRole('img', { name: '第 2 张照片' })).toHaveCount(0)
  await shot(page, `${info.project.name}-4-photos`)
  await page.getByRole('button', { name: '交给老师（1 张）' }).click()

  // grading → result
  await expect(page.getByRole('heading', { name: '正在批改…' })).toBeVisible()
  // exact spelling score over every word; the grade waits for the one line the teacher must check
  await expect(page.getByLabel('拼写 8 / 12')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByLabel('等级待确认')).toBeVisible()
  await expect(page.getByText(/还有 1 个老师确认中/)).toBeVisible()
  await expect(page.getByText(/中文意思写对了 \d+ 个 · 词性写对了 \d+ 个/)).toBeVisible()
  // default view: the child's own sheet marked in red pen, like a teacher marks paper
  const paper = page.locator('.marked-photo')
  await expect(paper.getByRole('img', { name: /你的听写纸/ })).toBeVisible()
  await expect(paper.locator('[data-mark="tick"]')).toHaveCount(8)
  await expect(paper.locator('[data-mark="cross"]')).toHaveCount(3)
  await expect(paper.locator('[data-mark="fix"]')).toHaveCount(3) // the right spelling next to each ✗
  await expect(paper.locator('[data-mark="circle"]')).toHaveCount(6) // 中文 / 词性: circled, never ✗
  await expect(paper.locator('[data-mark="pending"]')).toHaveCount(1)
  await expect(paper.locator('[data-mark="score"]')).toHaveText('8/12')
  // tapping a box shows that word
  await paper.locator('.mark-hit').nth(2).click({ force: true })
  await expect(page.locator('.result-list .result-row')).toHaveCount(1)
  await expect(page.locator('.result-list .result-row')).toHaveAttribute('data-state', 'wrong')
  // the list view still has every word
  await page.getByRole('tab', { name: '看列表' }).click()
  await expect(page.locator('.result-row')).toHaveCount(12)
  await expect(page.locator('.result-row[data-state="wrong"]')).toHaveCount(3)
  await expect(page.locator('.result-extra .circled')).toHaveCount(6)
  await expect(page.locator('.result-extra', { hasText: '✗' })).toHaveCount(0)
  await expect(page.getByLabel('拼写错')).toHaveCount(3)
  await page.getByRole('tab', { name: '批改后的作业' }).click()
  await expect(page.getByRole('link', { name: /去练习拼错的 3 个词/ })).toBeVisible()
  await page.waitForTimeout(1200) // let the pen marks finish drawing
  await shot(page, `${info.project.name}-5-result`)

  await page.getByRole('button', { name: '离开听写' }).click()
  await expect(page.getByRole('link', { name: /听写 · 12 个词/ })).toContainText('已批改')
})

test('printable sheet', async ({ page }, info) => {
  await page.goto('/dictation/sheet?n=20')
  await expect(page.locator('.dictation-sheet .sheet-box')).toHaveCount(20)
  await expect(page.locator('.dictation-sheet .sheet-box').last()).toContainText('20')
  await shot(page, `${info.project.name}-6-sheet`)
})

test('teacher: 听写 page, assign dialog with recommended lists, review', async ({ page, request }, info) => {
  const teacher = await teacherApi(request)
  for (const [i, name] of ['小明', '小红'].entries()) await teacher.post('/students', { studentNumber: `e2e-dt${i}-${info.project.name}-${Date.now() % 100000}`, displayName: name, password: 'pass1' })

  await page.goto('/teacher/login')
  await page.getByLabel('用户名').fill(TEACHER_USER)
  await page.getByLabel('密码').fill(TEACHER_PASS)
  await page.getByRole('button', { name: '登录' }).click()
  await page.getByRole('link', { name: '听写' }).first().click()
  await expect(page.getByRole('heading', { name: '听写', exact: true })).toBeVisible()
  await shot(page, `${info.project.name}-7-teacher-list`)

  await page.getByRole('button', { name: '布置听写' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '全选' }).click()
  await expect(dialog.getByText('每个学生的词（系统推荐）')).toBeVisible()
  await expect(dialog.getByText(/\d+ 个词/).first()).toBeVisible()
  await dialog.getByRole('button', { name: '调整' }).first().click()
  const remove = dialog.getByRole('button', { name: /^去掉 / })
  const before = await remove.count()
  expect(before).toBeGreaterThan(0)
  await remove.first().click()
  await expect(remove).toHaveCount(before - 1)
  await dialog.getByRole('button', { name: /更多设置/ }).click()
  await expect(dialog.getByLabel('速度（每个词之后等多久）')).toBeVisible()
  await shot(page, `${info.project.name}-8-teacher-assign`)
  await dialog.getByRole('button', { name: /布置给 \d+ 名学生/ }).click()
  await expect(page.getByText(/试用版，未保存/)).toBeVisible()

  await page.getByRole('link', { name: '去确认' }).first().click()
  await expect(page.getByText('1 个需要你看一下')).toBeVisible()
  const publish = page.getByRole('button', { name: /还有 1 个要确认/ })
  await expect(publish).toBeDisabled()
  await page.waitForTimeout(1200)
  await shot(page, `${info.project.name}-9-teacher-review`)
  await expect(page.getByText('等级待确认')).toBeVisible()
  await page.getByRole('combobox', { name: '判断' }).first().selectOption('correct')
  await expect(page.getByText(/拼写 9 \/ 12/)).toBeVisible()
  await expect(page.getByText('B 良好', { exact: true })).toBeVisible() // 9/12 = exactly 75%
  await page.getByRole('button', { name: '确认并发布' }).click()
  await expect(page.getByRole('button', { name: '已发布给学生' })).toBeVisible()
})
