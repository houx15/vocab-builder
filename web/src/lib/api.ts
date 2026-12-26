import createClient, { type Middleware } from 'openapi-fetch'
import type { components, paths } from '../gen/api'

/**
 * Typed API client generated from api/openapi.yaml (spec 10.3/10.6).
 * Sessions are HttpOnly cookies; mutating requests carry the CSRF token
 * (double-submit: the non-HttpOnly `vb_csrf` cookie → `X-CSRF-Token` header).
 *
 * Gate 1 (single-gate account isolation): every authenticated server response carries
 * `X-Auth-User: <teacher|student>:<uuid>`. If it ever differs from `expectedAccount`,
 * this client drops the answer immediately and notifies mismatch listeners so neither
 * teacher nor pupil views can ever paint another account's data.
 */
export type Schemas = components['schemas']
export type ApiError = Schemas['Error']

export const ACCOUNT_EVENT_KEY = 'vb.account.event'
export const PENDING_LOGOUT_KEY = 'vb.logout.pending'

export function markPendingLogout(): void {
  try {
    localStorage.setItem(PENDING_LOGOUT_KEY, '1')
  } catch {
    /* ignore */
  }
}

export function clearPendingLogout(): void {
  try {
    localStorage.removeItem(PENDING_LOGOUT_KEY)
  } catch {
    /* ignore */
  }
}

export function hasPendingLogout(): boolean {
  try {
    return localStorage.getItem(PENDING_LOGOUT_KEY) === '1'
  } catch {
    return false
  }
}

let flushingLogout: Promise<boolean> | null = null

/**
 * Flush an offline logout to the server before accepting any cookie or new sign-in (Codex 1).
 * Clears `PENDING_LOGOUT_KEY` ONLY once the server confirms logout (2xx or 401).
 */
export async function flushPendingLogout(): Promise<boolean> {
  if (!hasPendingLogout()) return true
  if (flushingLogout) return flushingLogout
  flushingLogout = (async () => {
    try {
      await call(api.POST('/auth/logout'))
      clearPendingLogout()
      return true
    } catch (e) {
      if (e instanceof ApiFailure && (e.status === 401 || e.status === 403)) {
        clearPendingLogout()
        return true
      }
      return false
    } finally {
      flushingLogout = null
    }
  })()
  return flushingLogout
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (hasPendingLogout()) void flushPendingLogout()
  })
}

function csrfFromCookie(): string | null {
  const m = document.cookie.match(/(?:^|;\s*)vb_csrf=([^;]+)/)
  return m ? decodeURIComponent(m[1]) : null
}

let expectedAccount: string | null = null

/** Set the account ("teacher:<id>" | "student:<id>" | null) that this tab is currently showing. */
export function setExpectedAccount(account: string | null): void {
  expectedAccount = account
}

export function getExpectedAccount(): string | null {
  return expectedAccount
}

export function broadcastAccountChange(account: string | null): void {
  try {
    localStorage.setItem(
      ACCOUNT_EVENT_KEY,
      JSON.stringify({ account, ts: Date.now(), nonce: Math.random().toString(36).slice(2) }),
    )
  } catch {
    /* ignore storage quota */
  }
}

export function parseAccountEvent(raw: string | null): string | null {
  if (!raw) return null
  try {
    const p = JSON.parse(raw) as { account?: unknown }
    return typeof p?.account === 'string' && p.account ? p.account : null
  } catch {
    return null
  }
}

const unauthorizedHandlers = new Set<() => void>()
/** Register a callback for any 401 (session expired / revoked). Returns an unsubscribe function. */
export function setUnauthorizedHandler(fn: () => void): () => void {
  unauthorizedHandlers.add(fn)
  return () => unauthorizedHandlers.delete(fn)
}

const accountMismatchHandlers = new Set<(actual: string) => void>()
/** Register a callback when a server response carries a different X-Auth-User than expectedAccount. */
export function setAccountMismatchHandler(fn: (actual: string) => void): () => void {
  accountMismatchHandlers.add(fn)
  return () => accountMismatchHandlers.delete(fn)
}

/** Remember which expectedAccount each outgoing request was started under so late 401s from a prior account are ignored. */
const requestAccount = new WeakMap<Request, string | null>()

function checkResponseAccount(response: Response, url: string): boolean {
  if (url.includes('/auth/')) return true
  const actual = response.headers?.get?.('X-Auth-User')
  if (expectedAccount && actual && actual !== expectedAccount) {
    accountMismatchHandlers.forEach((fn) => fn(actual))
    return false
  }
  return true
}

const auth: Middleware = {
  onRequest({ request }) {
    requestAccount.set(request, expectedAccount)
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const t = csrfFromCookie()
      if (t) request.headers.set('X-CSRF-Token', t)
    }
    return request
  },
  onResponse({ response, request }) {
    if (response.status === 401 && !request.url.includes('/auth/')) {
      const startedUnder = requestAccount.get(request)
      // Ignore late 401s belonging to an earlier account after switching accounts.
      if (startedUnder === expectedAccount) {
        unauthorizedHandlers.forEach((fn) => fn())
      }
    } else {
      checkResponseAccount(response, request.url)
    }
    return response
  },
}

export const api = createClient<paths>({ baseUrl: '/api/v1', credentials: 'same-origin' })
api.use(auth)

/** Thrown for non-2xx responses; `message` is the server's child/teacher-friendly Chinese text. */
export class ApiFailure extends Error {
  status: number
  code: string
  body: ApiError | undefined
  constructor(status: number, body: ApiError | undefined) {
    super(body?.message ?? (status === 0 ? '网络连接不上，请检查网络后再试。' : '出了点问题，请稍后再试。'))
    this.status = status
    this.code = body?.code ?? (status === 0 ? 'network' : 'unknown')
    this.body = body
  }
}

/** Unwrap an openapi-fetch result: data on success, ApiFailure otherwise (network errors → status 0). */
export async function call<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  let r: Awaited<typeof p>
  try {
    r = await p
  } catch {
    throw new ApiFailure(0, undefined)
  }
  const actual = r.response?.headers?.get?.('X-Auth-User')
  const url = r.response?.url ?? ''
  if (!url.includes('/auth/') && expectedAccount && actual && actual !== expectedAccount) {
    accountMismatchHandlers.forEach((fn) => fn(actual))
    throw new ApiFailure(409, { code: 'account_changed', message: '账号已切换，请重新查看。' })
  }
  if (r.response.ok) return r.data as T
  throw new ApiFailure(r.response.status, r.error as ApiError | undefined)
}
