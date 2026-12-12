import { create } from 'zustand'
import { api, call } from '../lib/api'
import { forgetStudent } from '../lib/session'
import { clearContentCache } from '../lib/content'
import { clearTeacherCache } from './data'
import type { SessionInfo, TeacherLoginRequest } from './types'

interface TeacherAuth {
  /** 'unknown' until GET /auth/me has answered. */
  status: 'unknown' | 'in' | 'out'
  session: SessionInfo | null
  /** Restore the session from the cookie (GET /auth/me). Only teacher sessions count. */
  restore: () => Promise<void>
  /** POST /auth/teacher/login; throws ApiFailure with a Chinese message. */
  login: (body: TeacherLoginRequest) => Promise<SessionInfo>
  logout: () => Promise<void>
  /** Session expired / revoked (any 401): forget it locally. */
  expire: () => void
}

function forget() {
  clearTeacherCache()
  clearContentCache()
}

let restoring: Promise<void> | null = null

export const useTeacherAuth = create<TeacherAuth>()((set, get) => ({
  status: 'unknown',
  session: null,
  restore: () => {
    if (get().status !== 'unknown') return Promise.resolve()
    // No CSRF cookie ⇒ no session (it is set on login and cleared on logout); skip the 401 round-trip.
    if (!/(?:^|;\s*)vb_csrf=/.test(document.cookie)) {
      set({ status: 'out', session: null })
      return Promise.resolve()
    }
    restoring ??= call(api.GET('/auth/me'))
      .then(
        (s) => set(s.user.userType === 'teacher' ? { status: 'in', session: s } : { status: 'out', session: null }),
        () => set({ status: 'out', session: null }),
      )
      .finally(() => {
        restoring = null
      })
    return restoring
  },
  login: async (body) => {
    const session = await call(api.POST('/auth/teacher/login', { body }))
    forgetStudent()
    clearTeacherCache()
    set({ status: 'in', session })
    return session
  },
  logout: async () => {
    try {
      if (get().session) await call(api.POST('/auth/logout'))
    } catch {
      // Already gone server-side — still log out locally.
    }
    forget()
    set({ status: 'out', session: null })
  },
  expire: () => {
    if (!get().session) return
    forget()
    set({ status: 'out', session: null })
  },
}))
