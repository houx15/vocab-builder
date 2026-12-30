import { expect, test, type Page } from '@playwright/test'
import { ensureTeacher, startApi, stopApi, studentLogin, teacherApi, unlock, REMOTE } from './helpers'

// Self-check is independent of a teacher. Submissions and grades must cross two browser sessions.
const SHOTS = process.env.E2E_SHOTS ?? ''
const shot = async (page: Page, name: string) => { if (!SHOTS) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: `${SHOTS}/${name}.png`, scale: 'css', fullPage: true, animations: 'disabled' }) }

test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(async () => {
  await stopApi()
})

/** A photo-like JPEG drawn in the page (lined paper with handwriting-ish text). */
async function samplePhoto(page: Page, lines: string[]): Promise<Buffer> {
  const b64 = await page.evaluate((answers) => {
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
    answers.forEach((line, i) => g.fillText(`${i + 1}.  ${line}`, 70, 110 + i * 70))
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]
  }, lines)
  return Buffer.from(b64, 'base64')
}

test('self-check is optional, has audio controls, and never gives a pretend score', async ({ page, request }, info) => {
  const teacher = await teacherApi(request)
  const studentNumber = `e2e-dict-${info.project.name}-${Date.now() % 100000}`
  await teacher.post('/students', { studentNumber, displayName: '听写小朋友', password: 'pass1' })
  await studentLogin(page, studentNumber, 'pass1')

  const card = page.getByRole('link', { name: /自己练听写/ })
  await expect(card).toContainText('不交给老师')
  await expect(page.getByRole('region', { name: '老师布置的' })).toContainText('老师还没有布置作业')
  await expect(page.getByTestId('home-book-progress')).toContainText('查看单词表')
  await shot(page, `${info.project.name}-1-home`)
  await card.click()

  // start screen: instructions, sample sheet, print link; start enables once audio is loaded
  await expect(page.getByRole('heading', { name: '准备好纸和笔' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('img', { name: '听写纸的写法示例' }).locator('.sheet-box')).toHaveCount(6)
  await expect(page.getByRole('link', { name: /打印听写纸/ })).toHaveAttribute('href', '/dictation/sheet?n=12')
  const start = page.getByRole('button', { name: '开始听写' })
  await expect(start).toBeEnabled({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: '重新听写' })).toHaveCount(0)
  await shot(page, `${info.project.name}-2-start`)
  await start.click()

  // listening: only the count, the wave and the controls — no word on screen
  const count = page.locator('.dictation-count')
  await expect(count).toContainText('第 1 个')
  await expect(count).toContainText('共 12 个')
  await expect(page.getByRole('status').filter({ hasText: '仔细听' })).toBeVisible()
  // writing hint: an empty template row for this line, in the order 英文 词性 中文, never the word
  const hint = page.getByRole('img', { name: '写在第 1 格：上面英文，下面词性和中文' })
  await expect(hint).toHaveText(/^1\s*英文\s*词性\s*中文$/)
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
  await page.getByRole('button', { name: /下一个|写好了/ }).click()
  await expect(count).toContainText('第 3 个')

  // a reload resumes at the same word
  await page.reload()
  await unlock(page) // a full load goes through the audio-unlock screen, which returns here
  await expect(page.locator('.dictation-count')).toContainText('第 3 个', { timeout: 15_000 })

  for (let n = 3; n <= 12; n++) await page.getByRole('button', { name: /下一个|写好了/ }).click()

  await expect(page.getByRole('heading', { name: '对照答案，自己检查' })).toBeVisible()
  await expect(page.locator('.result-row[data-state="practice"]')).toHaveCount(12)
  await expect(page.locator('input[type=file], .result-score, .result-grade')).toHaveCount(0)
  await shot(page, `${info.project.name}-4-practice`)
  await page.getByRole('link', { name: '回到首页' }).click()
  await expect(card).toContainText('查看答案')
  expect((await (await page.request.get('/api/v1/me/dictations')).json()).items).toEqual([])
})

test('printable sheet', async ({ page }, info) => {
  await page.goto('/dictation/sheet?n=20')
  await expect(page.locator('.dictation-sheet .sheet-box')).toHaveCount(20)
  await expect(page.locator('.dictation-sheet .sheet-box').last()).toContainText('20')
  await shot(page, `${info.project.name}-6-sheet`)
})


test('teacher assigns learned words, child hands in photos, teacher grades, child sees the same result', async ({ page, browser, request }, info) => {
  test.skip(!!REMOTE || !!process.env.E2E_CONTENT, 'local tb1 exercise with a disposable class')
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  const teacher = await teacherApi(request)
  const num = 'qa-d-' + Date.now()
  const name = info.project.name === 'tablet' ? '小树' : '小米'
  await teacher.post('/students', { studentNumber: num, displayName: name, password: 'pass1' })
  await studentLogin(page, num, 'pass1')
  const t = await browser.newPage({ viewport: page.viewportSize() })
  t.on('pageerror', (err) => errors.push(err.message))
  await teacherApi(t.request)
  await t.goto('/teacher/dictation')
  await expect(t.getByRole('heading', { name: '听写', exact: true })).toBeVisible()
  await expect(t.getByRole('listitem').filter({ hasText: num })).toHaveCount(0)
  await t.getByRole('button', { name: '布置听写' }).click()
  const dialog = t.getByRole('dialog')
  const title = '农场里的动物'
  await dialog.getByLabel('听写标题').fill(title)
  await dialog.getByLabel('每人最多几个词').fill('4')
  await dialog.getByRole('checkbox', { name, exact: true }).check()
  await dialog.getByRole('button', { name: '预览词表' }).click()
  await expect(dialog.getByText('还没有可听写的词')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '布置给 1 名学生' })).toBeDisabled()
  await dialog.getByRole('button', { name: '返回修改' }).click()

  // Give this new student four learned words through the normal attempts service.
  const unitId = 'tb1-g3a-u1'
  const manifest = await (await page.request.get('/api/v1/content/units/' + unitId + '/manifest')).json()
  const pack = await (await page.request.get(manifest.packUrl)).json()
  const csrf = (await page.context().cookies()).find((c) => c.name === 'vb_csrf')!.value
  const attempts = pack.words.slice(0, 4).map((w: { id: string }) => ({
    id: crypto.randomUUID(), wordId: w.id, unitId, context: 'learn', activity: 'S5_spell',
    correct: true, hintsUsed: 0, clientTs: new Date().toISOString(),
  }))
  expect((await page.request.post('/api/v1/me/attempts:batch', {
    data: { attempts }, headers: { 'X-CSRF-Token': csrf },
  })).ok()).toBeTruthy()
  await dialog.getByRole('button', { name: '预览词表' }).click()
  await expect(dialog.getByText(/4 个词/)).toBeVisible()
  await shot(t, `${info.project.name}-7-preview`)
  const publishTask = dialog.getByRole('button', { name: '布置给 1 名学生' })
  await publishTask.click()
  await expect(t.getByText(/已给 1 名学生布置听写/)).toBeVisible()
  const row = t.getByRole('listitem').filter({ hasText: num }).filter({ hasText: title })
  await expect(row).toContainText('待交卷')
  await expect(row).not.toContainText('拼写')
  await shot(t, `${info.project.name}-8-list`)

  await page.bringToFront()
  await page.getByRole('button', { name: '刷新作业' }).click()
  const homework = page.getByRole('region', { name: '老师布置的' })
  const link = homework.getByRole('link', { name: /农场里的动物/ })
  await expect(link).toContainText('4 个词')
  const task = (await (await page.request.get('/api/v1/me/dictations')).json()).items[0]
  await shot(page, `${info.project.name}-9-assigned`)
  await link.click()
  await page.getByRole('button', { name: '开始听写' }).click()
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: /下一个|写好了/ }).click()
  // photos
  await expect(page.getByRole('heading', { name: /拍下你的听写纸/ })).toBeVisible()
  await page.goto('/home')
  await unlock(page)
  await page.locator('.garden-action', { hasText: '拍照交作业' }).click()
  await expect(page.getByRole('heading', { name: /拍下你的听写纸/ })).toBeVisible()
  const submit = page.getByRole('button', { name: /提交给老师/ })
  await expect(submit).toBeDisabled()
  const photo = await samplePhoto(page, task.words.map((w: { text: string; zh: string; pos: string }, i: number) =>
    `${w.text}${i === 0 ? 'x' : ''}    ${w.zh}   ${w.pos}`))
  await page.locator('input[type=file][multiple]').setInputFiles([
    { name: 'p1.jpg', mimeType: 'image/jpeg', buffer: photo },
    { name: 'p2.jpg', mimeType: 'image/jpeg', buffer: photo },
    { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('bad data') },
  ])
  await expect(page.getByRole('alert')).toContainText('照片打不开')
  await expect(page.getByRole('img', { name: '第 2 张照片' })).toBeVisible()
  await page.getByRole('button', { name: '删除第 2 张' }).click()
  await expect(page.getByRole('img', { name: '第 2 张照片' })).toHaveCount(0)
  const kept = page.getByRole('img', { name: '第 1 张照片' })
  expect(await kept.evaluate(async (img: HTMLImageElement) => (await fetch(img.src)).ok)).toBe(true)
  await page.getByRole('button', { name: '放大第 1 张照片' }).click()
  const zoom = page.getByRole('dialog', { name: '检查照片' })
  await expect(zoom).toBeVisible()
  await zoom.getByRole('button', { name: '关闭' }).click()
  await expect(zoom).toBeHidden()
  await shot(page, `${info.project.name}-4-photos`)

  const url = '**/me/dictations/*/submit'
  await page.route(url, route => route.abort())
  await page.getByRole("checkbox", {name: /只有答题区/}).check()
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('重新提交')
  await expect(kept).toBeVisible()
  await page.unroute(url)
  await page.getByRole('button', { name: '重新提交' }).click()
  await expect(page.getByRole('heading', { name: '已交给老师' })).toBeVisible()
  await page.reload()
  await unlock(page)
  await expect(page.getByRole('heading', { name: '已交给老师' })).toBeVisible()
  await expect(page.locator('.result-score')).toHaveCount(0)
  await shot(page, `${info.project.name}-10-received`)

  await t.bringToFront()
  await t.getByRole('button', { name: '刷新' }).click()
  await expect(row).toContainText('待复核')
  const today = await (await t.request.get('/api/v1/daily')).json()
  const submitted = today.students.find((s: {studentNumber: string}) => s.studentNumber === num)
  expect(submitted.tasks).toContainEqual(expect.objectContaining({kind:'dictation', done:true, pendingReview:true}))
  // Exercise the review UI on the submitted paper without sending the photo
  // to a provider. Simulate a missed typo and one uncertain transcription.
  const draft = await browser.newPage({ viewport: page.viewportSize(), storageState: await t.context().storageState() })
  const endpoint = '**/api/v1/dictations/' + task.id
  await draft.route(endpoint, async route => {
    const response = await route.fetch()
    await route.fulfill({response, json:{...await response.json(), suggestionsEnabled:true}})
  })
  await draft.route(endpoint + '/suggest', async route => {
    expect(route.request().postDataJSON()).toEqual({anonymousConfirmed:true})
    await route.fulfill({json:{items:task.words.map((w:{text:string}, i:number) =>
      i===1 ? {unclear:true} : {en:w.text, spelling:'correct', meaning:'correct', wordClass:'correct', unclear:false})}})
  })
  await draft.goto('/teacher/dictation/review/' + task.id)
  await draft.getByRole('button', { name:'生成复核建议' }).click()
  const confirmDraft = draft.getByRole('button', {name:'确认发送并生成'})
  await expect(confirmDraft).toBeDisabled()
  await draft.getByRole('checkbox',{name:/我已核对每张照片/}).check()
  await confirmDraft.click()
  await expect(draft.getByText(/AI 草稿/)).toBeVisible()
  await expect(draft.getByText('其余全对',{exact:true})).toHaveCount(0)
  await expect(draft.getByRole('button',{name:'发布结果'})).toBeDisabled()
  await draft.getByLabel('第 1 题拼写').selectOption('wrong')
  await draft.getByRole('button',{name:'第 2 题未填项都对'}).click()
  await expect(draft.getByLabel('第 1 题拼写')).toHaveValue('wrong')
  await expect(draft.getByRole('button',{name:'发布结果'})).toBeEnabled()
  await draft.close()
  expect((await (await t.request.get('/api/v1/dictations/'+task.id)).json()).status).toBe('submitted')
  await row.getByRole('link', { name: '去复核' }).click()
  const image = t.getByRole('img', { name: '作业照片 1', exact: true })
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await t.getByLabel('第 1 题拼写').selectOption('wrong')
  await t.getByRole('button', { name: '跳到待复核处' }).click()
  await expect(t.getByLabel('第 1 题中文')).toBeFocused()
  await t.getByRole('button', { name: '其余全对' }).click()
  await expect(t.getByText('已完成复核')).toBeVisible()
  await expect(t.getByLabel('第 1 题拼写')).toHaveValue('wrong')
  await t.getByLabel('给学生的评语').fill('留意第一个单词的结尾。')
  await t.evaluate(() => window.scrollTo(0, 0))
  await shot(t, `${info.project.name}-11-grade`)
  await t.getByRole('button', { name: '发布结果' }).click()
  await t.getByRole('dialog').getByRole('button', { name: '确认发布' }).click()
  await expect(t.getByText(/已发布给学生/).first()).toBeVisible()
  await t.goto('/teacher/dictation')
  await expect(row).toContainText('拼写 3 / 4')
  await row.getByRole('link', { name: '查看结果' }).click()
  await t.getByRole('button', { name: '错词再听写' }).click()
  await t.getByRole('dialog').getByRole('button', { name: '确认布置' }).click()
  await expect(t.getByText(/已布置错词听写/).first()).toBeVisible()
  await t.close()

  await page.bringToFront()
  const refresh = page.getByRole('button', { name: '刷新结果' })
  if (await refresh.isVisible()) await refresh.click()
  await expect(page.getByLabel('拼写 3 / 4')).toBeVisible()
  await expect(page.getByText('留意第一个单词的结尾。')).toBeVisible()
  await expect(page.locator('.result-row[data-state="wrong"]')).toHaveCount(1)
  await expect(page.locator('.result-row[data-state="wrong"]')).toContainText(task.words[0].text)
  await shot(page, `${info.project.name}-12-result`)
  await page.getByRole('link', { name: '回到首页' }).click()
  await expect(homework.locator('[data-dictation="published"]')).toContainText('查看听写结果')
  await expect(homework.locator('[data-dictation="assigned"]')).toContainText('1 个词')
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.locator('.garden-action')).toBeInViewport()
  await expect(homework.locator('[data-dictation="assigned"]')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await shot(page, `${info.project.name}-13-phone`)
  expect((await (await page.request.get('/api/v1/me/home')).json()).relearnCount).toBe(1)
  expect(errors).toEqual([])
})
