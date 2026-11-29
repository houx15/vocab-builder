import createClient, { type Middleware } from 'openapi-fetch'
import type { components, paths } from '../gen/api'

/**
 * Typed API client generated from api/openapi.yaml (spec 10.3/10.6).
 * Sessions are HttpOnly cookies; mutating requests carry the CSRF token
 * (double-submit: the non-HttpOnly `vb_csrf` cookie → `X-CSRF-Token` header).
 */
export type Schemas = components['schemas']
export type ApiError = Schemas['Error']

function csrfFromCookie(): string | null {
  const m = document.cookie.match(/(?:^|;\s*)vb_csrf=([^;]+)/)
  return m ? decodeURIComponent(m[1]) : null
}

const unauthorizedHandlers = new Set<() => void>()
/** Register a callback for any 401 (session expired / revoked). Returns an unsubscribe function. */
export function setUnauthorizedHandler(fn: () => void): () => void {
  unauthorizedHandlers.add(fn)
  return () => unauthorizedHandlers.delete(fn)
}

const auth: Middleware = {
  onRequest({ request }) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const t = csrfFromCookie()
      if (t) request.headers.set('X-CSRF-Token', t)
    }
    return request
  },
  onResponse({ response, request }) {
    if (response.status === 401 && !request.url.includes('/auth/')) unauthorizedHandlers.forEach((fn) => fn())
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
  if (r.response.ok) return r.data as T
  throw new ApiFailure(r.response.status, r.error as ApiError | undefined)
}
