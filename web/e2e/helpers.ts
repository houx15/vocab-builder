import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, type APIRequestContext, type Page } from '@playwright/test'

/** Shared setup for the e2e specs: the real Go API (built by scripts/e2e.sh) on :8081 and a teacher account. */

export const ROOT = resolve(import.meta.dirname, '../..')
// E2E_DB / E2E_API_PORT let two checkouts run the suite side by side (scripts/e2e.sh sets them).
const E2E_DB = process.env.E2E_DB ?? 'vocab_e2e'
const API_PORT = process.env.E2E_API_PORT ?? '8081'
export const DATABASE_URL = `postgres:///${E2E_DB}?sslmode=disable`
const SIGNING_KEY = 'e2e-signing-key-0123456789abcdefghijklmn'
let api: ChildProcess | null = null

/**
 * Online mode (scripts/e2e-online.sh): E2E_REMOTE is the ssh host of a deployed server and
 * E2E_BASE its URL. The API is not started here, the teacher comes from E2E_TEACHER_USER /
 * E2E_TEACHER_PASS (created and removed by the script), and SQL checks run over ssh.
 */
export const REMOTE = process.env.E2E_REMOTE ?? ''
export const TEACHER_USER = process.env.E2E_TEACHER_USER ?? 'e2e-teacher'
export const TEACHER_PASS = process.env.E2E_TEACHER_PASS ?? 'e2e-teacher-pass'

/** Runs a query on the test database (local, or the deployed one over ssh); rows of columns. */
export function psql(sql: string): string[][] {
  const out = REMOTE
    ? execFileSync('ssh', [REMOTE, 'docker exec -i vocab-db-1 psql -U vocab -d vocab -X -A -t -F "\t"'], { input: sql, encoding: 'utf8' })
    : execFileSync('psql', [`postgres:///${E2E_DB}`, '-X', '-A', '-t', '-F', '\t', '-c', sql], { encoding: 'utf8' })
  return out
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => l.split('\t'))
}

/** (Re)starts the API; `clockOffset` shifts the server clock (e.g. '25h' = "the next day"). */
export async function startApi(clockOffset = '') {
  if (REMOTE) {
    if (clockOffset) throw new Error('cannot shift the clock of a deployed server')
    return
  }
  await stopApi()
  api = spawn(resolve(ROOT, 'server/bin/e2e-server'), [], {
    env: {
      ...process.env,
      DATABASE_URL,
      SIGNING_KEY,
      CONTENT_DIR: process.env.E2E_CONTENT ? resolve(process.env.E2E_CONTENT) : resolve(ROOT, 'content'),
      STORAGE_DIR: resolve(ROOT, 'data/e2e-storage'),
      COOKIE_SECURE: 'false',
      AUTO_MIGRATE: 'true',
      LISTEN_ADDR: `:${API_PORT}`,
      DEV_CLOCK_OFFSET: clockOffset,
    },
    stdio: 'ignore',
  })
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://localhost:${API_PORT}/healthz`)).ok) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('API did not start')
}

/** Stops the API and waits for the port to be released (the next spec file starts its own). */
export async function stopApi() {
  const p = api
  api = null
  if (!p || p.exitCode !== null || p.signalCode !== null) return
  const exited = new Promise((r) => p.once('exit', r))
  p.kill()
  await exited
}

export async function ensureTeacher() {
  if (REMOTE) return
  await new Promise<void>((done) => {
    const p = spawn(resolve(ROOT, 'server/bin/e2e-vbadmin'), ['create-teacher', '-username', 'e2e-teacher', '-display-name', '测试老师'], {
      env: { ...process.env, DATABASE_URL, SIGNING_KEY, VBADMIN_PASSWORD: 'e2e-teacher-pass' },
      stdio: 'ignore',
    })
    p.on('exit', () => done()) // "already exists" on the second project is fine
  })
}

export async function teacherApi(request: APIRequestContext) {
  const login = await request.post('/api/v1/auth/teacher/login', { data: { username: TEACHER_USER, password: TEACHER_PASS } })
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
export async function unlock(page: Page) {
  const start = page.getByRole('button', { name: '开始', exact: true })
  const picker = page.getByRole('group', { name: '选择伙伴' })
  await start.or(picker).first().waitFor({ timeout: 10_000 })
  // Confirming a companion unlocks audio in the same user gesture.
  if (await picker.isVisible()) {
    await picker.getByRole('radio', { name: /绒绒/ }).click()
    await page.getByRole('button', { name: /就选/ }).click()
    await expect(picker).toBeHidden()
    return
  }
  await start.waitFor({ timeout: 10_000 })
  await start.click({ force: true })
}

/** Student login through the UI. */
export async function studentLogin(page: Page, studentNumber: string, password: string) {
  await page.goto('/login')
  await page.locator('input[autocomplete=username]').fill(studentNumber)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await unlock(page)
}
