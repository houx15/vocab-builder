import { create } from 'zustand'
import { api, call } from '../lib/api'
import { forgetStudent } from '../lib/session'
import { clearContentCache } from '../lib/content'
import { clearTeacherCache } from './data'
import type { SessionInfo, TeacherLoginRequest } from './types'

export const TEACHER_SESSION_KEY = 'vb.teacher.session'

interface TeacherAuth {
  /** 'unknown' until GET /auth/me has answered. */
  status: 'unknown' | 'in' | 'out'
  session: SessionInfo | null
  /** Restore the session from the cookie (GET /auth/me). Only teacher sessions count. */
  restore: (force?: boolean) => Promise<void>
  /** POST /auth/teacher/login; throws ApiFailure with a Chinese message. */
  login: (body: TeacherLoginRequest) => Promise<SessionInfo>
  logout: () => Promise<void>
  /** Session expired / revoked (any 401): forget it locally. */
  expire: () => void
  /** Synchronize sign-in / sign-out from another tab's storage event. */
  syncFromStorage: (raw: string | null) => 'logged_out' | 'switched' | 'unchanged'
}

function forget() {
  clearTeacherCache()
  clearContentCache()
}

function broadcastSession(userId: string | null) {
  try {
    localStorage.setItem(
      TEACHER_SESSION_KEY,
      JSON.stringify({ userId, ts: Date.now(), nonce: Math.random().toString(36).slice(2) }),
    )
  } catch {
    /* ignore private mode quota */
  }
}

function parseSessionUserId(raw: string | null): string | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { userId?: unknown }
    return typeof parsed?.userId === 'string' && parsed.userId ? parsed.userId : null
  } catch {
    return null
  }
}

let restoring: Promise<void> | null = null
let authEpoch = 0

export const useTeacherAuth = create<TeacherAuth>()((set, get) => ({
  status: 'unknown',
  session: null,
  restore: (force = false) => {
    if (!force && get().status !== 'unknown') return Promise.resolve()
    // No CSRF cookie ⇒ no session (it is set on login and cleared on logout); skip the 401 round-trip.
    if (!/(?:^|;\s*)vb_csrf=/.test(document.cookie)) {
      forget()
      set({ status: 'out', session: null })
      return Promise.resolve()
    }
    const epoch = authEpoch
    const run = call(api.GET('/auth/me'))
      .then(
        (s) => {
          if (epoch !== authEpoch) return
          if (s.user.userType === 'teacher') {
            set({ status: 'in', session: s })
          } else {
            forget()
            set({ status: 'out', session: null })
          }
        },
        () => {
          if (epoch !== authEpoch) return
          forget()
          set({ status: 'out', session: null })
        },
      )
      .finally(() => {
        if (restoring === run) restoring = null
      })
    restoring = run
    return run
  },
  login: async (body) => {
    const epoch = ++authEpoch
    restoring = null
    const session = await call(api.POST('/auth/teacher/login', { body }))
    if (epoch !== authEpoch) return session
    forgetStudent()
    forget()
    broadcastSession(session.user.id)
    set({ status: 'in', session })
    return session
  },
  logout: async () => {
    authEpoch++
    restoring = null
    try {
      if (get().session) await call(api.POST('/auth/logout'))
    } catch {
      // Already gone server-side — still log out locally.
    }
    forget()
    broadcastSession(null)
    set({ status: 'out', session: null })
  },
  expire: () => {
    if (!get().session) return
    authEpoch++
    restoring = null
    forget()
    broadcastSession(null)
    set({ status: 'out', session: null })
  },
  syncFromStorage: (raw) => {
    const nextUserId = parseSessionUserId(raw)
    const curUserId = get().session?.user.id ?? null
    // Always invalidate cache and abort in-flight requests whenever any tab changes auth state.
    authEpoch++
    restoring = null
    forget()
    if (!nextUserId) {
      set({ status: 'out', session: null })
      return 'logged_out'
    }
    if (nextUserId !== curUserId) {
      set({ status: 'unknown', session: null })
      void get().restore(true)
      return 'switched'
    }
    return 'unchanged'
  },
}))
