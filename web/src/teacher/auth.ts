import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { mockLogin } from '../mock/teacher'
import type { SessionInfo, TeacherLoginRequest } from './types'

interface TeacherAuth {
  session: SessionInfo | null
  /** Phase A: any non-empty input succeeds. Phase B: POST /auth/teacher/login. */
  login: (body: TeacherLoginRequest) => Promise<SessionInfo>
  logout: () => void
}

export const useTeacherAuth = create<TeacherAuth>()(
  persist(
    (set) => ({
      session: null,
      login: async (body) => {
        const session = mockLogin(body.username)
        set({ session })
        return session
      },
      logout: () => set({ session: null }),
    }),
    { name: 'vb-teacher-session', storage: createJSONStorage(() => sessionStorage) },
  ),
)
