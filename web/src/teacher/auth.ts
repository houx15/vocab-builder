import { create } from 'zustand'
import {
  ACCOUNT_EVENT_KEY,
  api,
  broadcastAccountChange,
  call,
  clearPendingLogout,
  flushPendingLogout,
  hasPendingLogout,
  markPendingLogout,
  parseAccountEvent,
  setExpectedAccount,
} from '../lib/api'
import { forgetStudent } from '../lib/session'
import { clearContentCache } from '../lib/content'
import { clearTeacherCache } from './data'
import type { SessionInfo, TeacherLoginRequest } from './types'

export const TEACHER_SESSION_KEY = ACCOUNT_EVENT_KEY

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
  /** Synchronize sign-in / sign-out from another tab's storage event or X-Auth-User mismatch. */
  syncAccount: (nextAccount: string | null) => 'logged_out' | 'switched' | 'unchanged'
  /** Backwards-compatible helper for storage event payloads. */
  syncFromStorage: (raw: string | null) => 'logged_out' | 'switched' | 'unchanged'
}

function forget() {
  clearTeacherCache()
  clearContentCache()
}

let restoring: Promise<void> | null = null
let authEpoch = 0

export const useTeacherAuth = create<TeacherAuth>()((set, get) => ({
  status: 'unknown',
  session: null,
  restore: (force = false) => {
    if (!force && get().status !== 'unknown') return Promise.resolve()
    // Codex 1: an offline logout on this device must not be undone by a still-valid cookie
    if (hasPendingLogout()) {
      setExpectedAccount(null)
      forget()
      set({ status: 'out', session: null })
      void flushPendingLogout()
      return Promise.resolve()
    }
    // No CSRF cookie ⇒ no session (it is set on login and cleared on logout); skip the 401 round-trip.
    if (!/(?:^|;\s*)vb_csrf=/.test(document.cookie)) {
      setExpectedAccount(null)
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
            setExpectedAccount(`teacher:${s.user.id}`)
            set({ status: 'in', session: s })
          } else {
            setExpectedAccount(null)
            forget()
            set({ status: 'out', session: null })
          }
        },
        () => {
          if (epoch !== authEpoch) return
          setExpectedAccount(null)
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
    if (hasPendingLogout()) await flushPendingLogout()
    const session = await call(api.POST('/auth/teacher/login', { body }))
    clearPendingLogout()
    if (epoch !== authEpoch) return session
    forgetStudent(false)
    forget()
    const acct = `teacher:${session.user.id}`
    setExpectedAccount(acct)
    broadcastAccountChange(acct)
    set({ status: 'in', session })
    return session
  },
  logout: async () => {
    authEpoch++
    restoring = null
    markPendingLogout()
    setExpectedAccount(null)
    forget()
    broadcastAccountChange(null)
    set({ status: 'out', session: null })
    await flushPendingLogout()
  },
  expire: () => {
    if (!get().session) return
    authEpoch++
    restoring = null
    setExpectedAccount(null)
    forget()
    broadcastAccountChange(null)
    set({ status: 'out', session: null })
  },
  syncAccount: (nextAccount) => {
    const curId = get().session?.user.id ?? null
    const curAccount = curId ? `teacher:${curId}` : null
    if (nextAccount && curAccount && nextAccount === curAccount) return 'unchanged'
    // Always invalidate cache and drop in-flight requests whenever any account change happens
    // (including teacher→student, teacherA→teacherB, or sign-out).
    authEpoch++
    restoring = null
    setExpectedAccount(null)
    forget()
    if (!nextAccount || !nextAccount.startsWith('teacher:')) {
      set({ status: 'out', session: null })
      return 'logged_out'
    }
    set({ status: 'unknown', session: null })
    void get().restore(true)
    return 'switched'
  },
  syncFromStorage: (raw) => {
    return get().syncAccount(parseAccountEvent(raw))
  },
}))
