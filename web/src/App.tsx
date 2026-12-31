import './lib/recordings'
import { LessonLoading } from './components/LessonLoading'
import { useStudyTime } from './lib/studyTime'
import { useStorageWarning } from './lib/outbox'
import { MotionConfig } from 'motion/react'
import { Component, type ReactNode, lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ACCOUNT_EVENT_KEY, api, ApiFailure, call, parseAccountEvent, setAccountMismatchHandler } from './lib/api'
import { isAudioUnlocked, unlockAudio } from './lib/audio'
import { forgetStudent, useSession } from './lib/session'
import { LoginPage, RequireStudent, StartPage, UnitCompletePage } from './student/pages'
import { GrowthPage } from './student/GrowthPage'
import { PupilHomePage } from './student/PupilHomePage'
import { SelfStudyPage, UnitHubPage } from './student/SelfStudyPage'
import { BookWordsPage, StudentPrintPage } from './student/books'
import { OfflineNotice } from './components/OfflineNotice'
// Heavy areas are code-split so teacher and pupil first pages stay fast.
const UnitLearnPage = lazy(() => import('./learn/UnitLearnPage').then((m) => ({ default: m.UnitLearnPage })))
const ReviewPage = lazy(() => import('./student/ReviewPage').then((m) => ({ default: m.ReviewPage })))
const BookTestPage = lazy(() => import('./student/BookTestPage').then((m) => ({ default: m.BookTestPage })))
const DictationPage = lazy(() => import('./dictation/DictationPage').then((m) => ({ default: m.DictationPage })))
const DictationSheetPage = lazy(() => import('./dictation/DictationPage').then((m) => ({ default: m.DictationSheetPage })))
const PreviewPage = lazy(() => import('./preview/PreviewPage').then((m) => ({ default: m.PreviewPage })))
const UnitReadPage = lazy(() => import('./student/UnitReadPage').then((m) => ({ default: m.UnitReadPage })))
const TeacherApp = lazy(() => import('./teacher/TeacherApp').then((m) => ({ default: m.TeacherApp })))

class PageLoadBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError(error: unknown) {
    if (!(error instanceof Error && /dynamic.*import|loading chunk|module script|importing a module/i.test(error.message))) throw error
    return { failed: true }
  }
  render() {
    return this.state.failed ? <LessonLoading name="页面" error="加载失败" /> : this.props.children
  }
}

function PageLoader({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return <PageLoadBoundary key={pathname}>
    <Suspense fallback={<LessonLoading name="页面" />}>{children}</Suspense>
  </PageLoadBoundary>
}

function StudentAccountGate() {
  useStudyTime()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const isTeacher = pathname.startsWith('/teacher')

  useEffect(() => {
    if (isTeacher) return

    const handleSwitch = (actual: string | null) => {
      const cur = useSession.getState().student
      if (!cur && !actual) return
      if (actual && cur && actual === `student:${cur.id}`) return
      forgetStudent(false)
      if (actual?.startsWith('student:')) {
        void useSession.getState().restore()
        navigate('/home', { replace: true })
      } else {
        navigate('/login', { replace: true })
      }
    }

    const offMismatch = setAccountMismatchHandler((actual) => handleSwitch(actual))

    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== ACCOUNT_EVENT_KEY) return
      handleSwitch(e.key === null ? null : parseAccountEvent(e.newValue))
    }

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      const cur = useSession.getState().student
      if (!cur) return
      void call(api.GET('/auth/me')).then(
        (me) => handleSwitch(`${me.user.userType}:${me.user.id}`),
        (err: unknown) => {
          // Only a clear 401 ends the student session; network/5xx errors keep it intact.
          if (err instanceof ApiFailure && err.status === 401) {
            handleSwitch(null)
          }
        },
      )
    }

    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      offMismatch()
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [isTeacher, navigate])

  return null
}

function StorageNotice() {
  const warning = useStorageWarning(useSession(s => s.student?.id))
  return warning ? <p role="alert" className="storage-notice w-full px-4 py-2 text-center text-sm font-semibold">{warning}</p> : null
}

export function App() {
  // Resume remembered student session only outside /teacher/* (TeacherApp restores teacher auth itself)
  useEffect(() => {
    if (!window.location.pathname.startsWith('/teacher')) {
      void useSession.getState().restore()
    }
  }, [])
  // Walk #2: unlock WebAudio silently on the very first tap/key anywhere so reloads go straight to /home.
  useEffect(() => {
    const unlock = () => {
      if (!isAudioUnlocked()) unlockAudio()
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('keydown', unlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])
  return (
    // reducedMotion="user": honours prefers-reduced-motion (spec 9.4)
    <MotionConfig reducedMotion="user">
      <OfflineNotice />
      <StorageNotice />
      <BrowserRouter>
        <StudentAccountGate />
        <PageLoader>
          <Routes>
            <Route path="/" element={<Navigate to="/login" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/start" element={<RequireStudent><StartPage /></RequireStudent>} />
            <Route path="/home" element={<RequireStudent><PupilHomePage /></RequireStudent>} />
            <Route path="/review" element={<RequireStudent><ReviewPage /></RequireStudent>} />
            <Route path="/unit/:unitId" element={<RequireStudent><UnitLearnPage /></RequireStudent>} />
            <Route path="/unit/:unitId/complete" element={<RequireStudent><UnitCompletePage /></RequireStudent>} />
            <Route path="/dictation/sheet" element={<DictationSheetPage />} />
            <Route path="/dictation/:attemptId" element={<RequireStudent><DictationPage /></RequireStudent>} />
            <Route path="/growth" element={<RequireStudent><GrowthPage /></RequireStudent>} />
            <Route path="/collection" element={<RequireStudent><GrowthPage defaultTab="album" /></RequireStudent>} />
            <Route path="/books" element={<RequireStudent><SelfStudyPage /></RequireStudent>} />
            <Route path="/books/:bookId/units/:unitId" element={<RequireStudent><UnitHubPage /></RequireStudent>} />
            <Route path="/preview" element={<RequireStudent><PreviewPage /></RequireStudent>} />
            <Route path="/books/:bookId/preview" element={<RequireStudent><PreviewPage /></RequireStudent>} />
            <Route path="/read/:unitId" element={<RequireStudent><UnitReadPage /></RequireStudent>} />
            <Route path="/books/:bookId/words" element={<RequireStudent><BookWordsPage /></RequireStudent>} />
            <Route path="/print" element={<RequireStudent><StudentPrintPage /></RequireStudent>} />
            <Route path="/test/:testId" element={<RequireStudent><BookTestPage /></RequireStudent>} />
            <Route path="/teacher/*" element={<TeacherApp />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </PageLoader>
      </BrowserRouter>
    </MotionConfig>
  )
}
