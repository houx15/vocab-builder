import { expect, test, type ElementHandle, type Page, type TestInfo } from '@playwright/test'
import { ensureTeacher, psql, startApi, stopApi, studentLogin, teacherApi, unlock } from './helpers'

/**
 * Plays the WHOLE unit like a child — every step from login to the unit-complete page,
 * without the developer jump menu — so a screen a child cannot get past fails this test.
 *
 * The learning UI marks what a child who knows the answer would do next:
 *   [data-qa-next]          the element to tap next (correct option, next tile, continue button…)
 *   [data-qa-type="word"]   a spelling screen: type the word on the keyboard and press Enter
 *   [data-qa-busy]          something long is playing (whole-text listening): be more patient
 *   [data-stage]            which stage is on screen (diagnostics only)
 * The loop below just follows those hooks, plus a few deliberate mistakes.
 */

/** E2E_UNITS=a,b,c plays several units (e.g. with E2E_CONTENT pointing at another content root). */
const UNITS = (process.env.E2E_UNITS ?? 'tb1-g3a-u1').split(',').map((u) => u.trim()).filter(Boolean)
const IDLE_MS = 20_000 // nothing to do for this long → the child is stuck
const BUSY_MS = 120_000 // …unless a long audio (whole text) is playing
const SAME_TARGET_MAX = 4 // tapping the same element this often without effect → stuck

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
})

test.beforeAll(async () => {
  await startApi()
  await ensureTeacher()
})
test.afterAll(async () => {
  await stopApi()
})

interface Snapshot {
  stages: string[]
  text: string
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => ({
    stages: [...document.querySelectorAll('[data-stage]')].map((e) => {
      const w = e.getAttribute('data-word-id')
      return e.getAttribute('data-stage')! + (w ? `(${w})` : '')
    }),
    text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 600),
  }))
}

async function failStuck(page: Page, info: TestInfo, why: string, trail: string[], problems: string[]): Promise<never> {
  const shot = info.outputPath(`stuck-${Date.now()}.png`)
  await page.screenshot({ path: shot, fullPage: true }).catch(() => {})
  await info.attach('stuck', { path: shot, contentType: 'image/png' }).catch(() => {})
  const s = await snapshot(page).catch(() => ({ stages: ['?'], text: '?' }))
  throw new Error(
    `Child is stuck: ${why}\n  url: ${page.url()}\n  stage: ${s.stages.join(' > ') || '(none)'}\n  visible text: ${s.text}\n  last actions:\n    ${trail.slice(-12).join('\n    ')}\n  page errors: ${problems.join(' | ') || '(none)'}\n  screenshot: ${shot}`,
  )
}

/** The stage (and word) the element belongs to, e.g. "S3(tb1-g3a-u1-w001)" or "T4-cloze". */
async function stageOf(el: ElementHandle): Promise<string> {
  return el.evaluate((n) => {
    const parts: string[] = []
    for (let e: Element | null = n as Element; e; e = e.parentElement) {
      const st = e.getAttribute('data-stage')
      if (st) parts.unshift(st + (e.getAttribute('data-word-id') ? `(${e.getAttribute('data-word-id')})` : ''))
    }
    return parts.join('>')
  })
}

/** Waits until the tapped element has taken effect: detached, unmarked or (for typing) answered. */
async function settled(page: Page, el: ElementHandle, attr: 'data-qa-next' | 'data-qa-type', ms = 10_000): Promise<boolean> {
  try {
    await page.waitForFunction(([n, a]) => !(n as Element).isConnected || !(n as Element).hasAttribute(a as string), [el, attr] as const, { timeout: ms })
    return true
  } catch {
    return false
  }
}

/**
 * Taps like a finger: centre the element first (so sticky bars at the screen edge do not cover
 * it, as a child would scroll), then click without waiting for pulsing animations to stop.
 */
async function tap(el: ElementHandle) {
  await el.evaluate((n) => (n as Element).scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }))
  await el.click({ force: true, timeout: 5000 })
}

for (const UNIT of UNITS)
test(`a child plays the whole unit, step by step, to the end${UNITS.length > 1 ? ` (${UNIT})` : ''}`, async ({ page, request }, info) => {
  test.setTimeout(20 * 60_000)
  const t0 = Date.now()

  // ---- errors anywhere in the page fail the test (401 on /auth/me before login is expected)
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    if (/\/auth\/me/.test(m.location().url) && /401/.test(m.text())) return
    problems.push(`console.error: ${m.text()} @ ${m.location().url}`)
  })
  // a picture or sound that fails to load never blocks the child, so check every response
  page.on('response', (r) => {
    if (r.status() >= 400 && /\/content\/|auth_key=|\.(mp3|webp|svg|png)(\?|$)/.test(r.url())) problems.push(`HTTP ${r.status()}: ${r.url()}`)
  })

  // ---- teacher: group (one per viewport project), student, assignment
  const studentNumber = `e2e-full-${info.project.name}-${UNIT.replace(/[^a-z0-9]/gi, '').slice(-8)}-${Date.now() % 100000}`
  const teacher = await teacherApi(request)
  const group = await teacher.post('/groups', { name: `E2E ${info.project.name} ${UNIT}`.slice(0, 32) })
  const created = await teacher.post('/students', { studentNumber, displayName: '小玩家', password: 'pass1', groupIds: [group.id] })
  await teacher.post('/assignments', { unitId: UNIT, studentIds: [created.student.id] })

  // ---- student logs in and opens the unit
  await studentLogin(page, studentNumber, 'pass1')
  const manifest = await (await page.request.get(`/api/v1/content/units/${UNIT}/manifest`)).json()
  const pack = await (await page.request.get(manifest.packUrl)).json()
  const words: { id: string; text: string; isSightWord: boolean; phonics: unknown[]; confusableWordIds?: string[]; wordParts?: { text: string }[] }[] = pack.words

  await page.goto(`/unit/${UNIT}`)
  await unlock(page)

  // ---- the auto child
  const trail: string[] = []
  const counts: Record<string, number> = {}
  const mistakes = { gqMC: false, uqMC: false, s5: false, s4: false }
  let lastTarget: ElementHandle | null = null
  let sameTarget = 0
  let idleSince = Date.now()
  const shots = { hint: '', spelling: '' } // S4 after the deliberate mistake: the sound hint, then the letters spelled out
  const shoot = async (k: keyof typeof shots) => {
    shots[k] = info.outputPath(`s4-${k}.png`)
    await page.screenshot({ path: shots[k] })
    await info.attach(`s4-${k}`, { path: shots[k], contentType: 'image/png' })
  }
  const partsShown = new Set<string>()
  const nextLoc = page.locator('[data-qa-next]:visible')
  const typeLoc = page.locator('[data-qa-type]:visible')

  while (!/\/unit\/.+\/complete/.test(page.url())) {
    const typeEl = (await typeLoc.count()) > 0 ? await typeLoc.first().elementHandle({ timeout: 1000 }).catch(() => null) : null
    const nextEl = !typeEl && (await nextLoc.count()) > 0 ? await nextLoc.first().elementHandle({ timeout: 1000 }).catch(() => null) : null
    const el = typeEl ?? nextEl
    if (!shots.spelling && (await page.locator('[data-qa-spelling]:visible').count()) > 0) await shoot('spelling')
    // S2: a word inside the word (father in grandfather) gets its frame with picture and meaning (decisions.md #74)
    for (const t of await page.locator('[data-qa-word-part]').evaluateAll((ns) => ns.map((n) => n.getAttribute('data-qa-word-part')!))) partsShown.add(t)

    if (!el) {
      const busy = (await page.locator('[data-qa-busy]').count()) > 0
      if (Date.now() - idleSince > (busy ? BUSY_MS : IDLE_MS)) await failStuck(page, info, `nothing to tap or type for ${Math.round((Date.now() - idleSince) / 1000)} s`, trail, problems)
      await page.waitForTimeout(200)
      continue
    }

    if (lastTarget && (await el.evaluate((a, b) => a === b, lastTarget))) {
      if (++sameTarget >= SAME_TARGET_MAX) await failStuck(page, info, `tapping the same element ${sameTarget} times has no effect`, trail, problems)
    } else sameTarget = 0
    lastTarget = el
    const stage = await stageOf(el)
    const kind = stage.split('>').pop()!.replace(/\(.*$/, '')
    counts[kind] = (counts[kind] ?? 0) + 1

    if (typeEl) {
      const word = (await typeEl.getAttribute('data-qa-type'))!
      if (!mistakes.s5 && stage.startsWith('S5')) {
        // deliberate misspelling: the screen must take it and offer a hint, then accept the right word
        mistakes.s5 = true
        await page.keyboard.type('zzq', { delay: 20 })
        await page.keyboard.press('Enter')
        await expect(page.getByText(/提示|照着拼/).first()).toBeVisible()
        await page.waitForTimeout(600) // the wrong letters are cleared after 450 ms
        trail.push(`${stage}: typed "zzq" (deliberately wrong)`)
      }
      await page.keyboard.type(word, { delay: 20 })
      await page.keyboard.press('Enter')
      trail.push(`${stage}: typed "${word}"`)
      if (!(await settled(page, typeEl, 'data-qa-type', 5000))) trail.push(`${stage}: "${word}" not accepted yet`)
    } else {
      // deliberate mistakes on the first GQ / UQ multiple choice and the first S4 tile
      const mc = await el.evaluate((n) => !!n.closest('[data-testid=mc]'))
      const wantWrong =
        (mc && stage.startsWith('GQ') && !mistakes.gqMC && (mistakes.gqMC = true)) ||
        (mc && stage.startsWith('UQ') && !mistakes.uqMC && (mistakes.uqMC = true)) ||
        (stage.startsWith('S4') && !mistakes.s4 && (mistakes.s4 = true))
      if (wantWrong) {
        const right = (await el.innerText()).trim()
        const scope = mc ? '[data-testid=mc] [data-option]' : '[data-stage=S4] .cursor-grab'
        const wrong = await page.evaluateHandle(
          ([sel, r]) => [...document.querySelectorAll(sel)].find((n) => !n.hasAttribute('data-qa-next') && (n as HTMLElement).innerText.trim() !== r) ?? null,
          [scope, right] as const,
        )
        const wrongEl = wrong.asElement()
        expect(wrongEl, `${stage}: a wrong option to pick`).not.toBeNull()
        trail.push(`${stage}: tapped "${(await wrongEl!.innerText()).trim()}" (deliberately wrong)`)
        await tap(wrongEl!)
        if (!mc) {
          // S4: the missed slot shows its sound (decisions.md #72)
          await page.locator('[data-qa-hint=sound]').first().waitFor({ timeout: 3000 }).then(() => shoot('hint'), () => trail.push(`${stage}: no sound hint after the mistake`))
        }
        if (mc) {
          // first choice is final: the question moves on (GQ: it comes back at the end; UQ: a short relearn starts)
          await settled(page, el, 'data-qa-next', 5000)
          idleSince = Date.now()
          continue
        }
        await page.waitForTimeout(500)
      }
      const label = (await el.innerText().catch(() => '')).trim().replace(/\s+/g, ' ').slice(0, 30) || (await el.getAttribute('aria-label')) || '(element)'
      await tap(el).catch((e) => trail.push(`${stage}: click failed: ${String(e).split('\n')[0]}`))
      trail.push(`${stage}: tapped "${label}"`)
      await settled(page, el, 'data-qa-next')
    }
    idleSince = Date.now()
  }

  await expect(page.getByText('单元完成！')).toBeVisible({ timeout: 20_000 })
  const secs = Math.round((Date.now() - t0) / 1000)
  console.log(`[${info.project.name}] unit complete after ${trail.length} actions in ${secs}s`, JSON.stringify(counts))
  expect(Object.values(shots).every(Boolean), 'S4: the missed block’s sound was shown, then its letters were spelled out').toBe(true)
  expect(problems.filter((p) => p.startsWith('HTTP')), 'every picture and sound loaded').toEqual([])
  expect(mistakes, 'every deliberate mistake was made').toEqual({ gqMC: true, uqMC: true, s5: true, s4: true })

  // ---- teacher sees the unit completed
  const dash = await teacher.get(`/units/${UNIT}/dashboard?groupId=${group.id}`)
  expect(dash.students[0].status).toBe('completed')
  const grid = dash.wordGrid.rows
  expect(grid).toHaveLength(1)
  expect(grid[0].masteredCount).toBeGreaterThan(0)

  // ---- the recorded attempts are plausible
  const sid = psql(`SELECT id FROM students WHERE student_number = '${studentNumber}' AND deleted_at IS NULL`)[0][0]
  const rows = psql(`SELECT context, activity, coalesce(word_id, ''), count(*) FROM attempts WHERE student_id = '${sid}' GROUP BY 1, 2, 3`)
  const n = (context: string, activity: string, wordId: string) => Number(rows.find((r) => r[0] === context && r[1] === activity && r[2] === wordId)?.[3] ?? 0)
  for (const w of words) {
    expect(n('learn', 'S1_view', w.id), `S1_view ${w.text}`).toBe(1)
    expect(n('learn', 'S5_spell', w.id), `S5_spell ${w.text}`).toBe(1)
    const whole = w.isSightWord || w.phonics.length < 2
    expect(n('learn', 'S2_tap', w.id), `S2_tap ${w.text}`).toBe(whole ? 0 : 1)
    expect(n('group_quiz', 'FLASHCARD_self', w.id), `flashcard ${w.text}`).toBeGreaterThanOrEqual(1)
  }
  const expectedParts = words.filter((w) => !w.isSightWord).flatMap((w) => (w.wordParts ?? []).map((p) => p.text))
  expect([...partsShown].sort(), 'word parts shown in S2').toEqual([...new Set(expectedParts)].sort())
  const total = (activity: string) => rows.filter((r) => r[1] === activity).reduce((a, r) => a + Number(r[3]), 0)
  expect(total('S3_blank')).toBeGreaterThan(0)
  expect(total('S4_assemble')).toBeGreaterThan(0)
  // S6 only runs when two of the unit's words are marked confusable with each other
  const ids = new Set(words.map((w) => w.id))
  const hasPairs = words.some((w) => (w.confusableWordIds ?? []).some((c: string) => ids.has(c)))
  if (hasPairs) expect(total('S6_discriminate')).toBeGreaterThan(0)
  else expect(total('S6_discriminate')).toBe(0)
  expect(total('T1_find')).toBeGreaterThan(0)
  expect(total('T3_complete')).toBe(2 * pack.texts.length) // listen + shadow per text
  expect(total('T4_cloze')).toBeGreaterThan(0)
  // the wrong UQ answer triggered a short relearn that ends with a spelling
  expect(rows.some((r) => r[0] === 'unit_quiz' && r[1] === 'S5_spell')).toBeTruthy()
  const [all, distinct] = psql(`SELECT count(*), count(DISTINCT id) FROM attempts WHERE student_id = '${sid}'`)[0]
  expect(Number(all)).toBe(Number(distinct))
  const byActivity: Record<string, number> = {}
  for (const r of rows) byActivity[`${r[0]}/${r[1]}`] = (byActivity[`${r[0]}/${r[1]}`] ?? 0) + Number(r[3])
  console.log(`[${info.project.name}] ${all} attempts`, JSON.stringify(byActivity))

  expect(problems, 'page errors / console errors').toEqual([])
})
