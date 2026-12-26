import { MotionConfig } from 'motion/react'
import { lazy, Suspense, useEffect } from 'react'
import { useSession } from './lib/session'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { CollectionPage, LoginPage, RequireStudent, StartPage, UnitCompletePage } from './student/pages'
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
const TeacherApp = lazy(() => import('./teacher/TeacherApp').then((m) => ({ default: m.TeacherApp })))

export function App() {
  // Resume remembered student session only outside /teacher/* (TeacherApp restores teacher auth itself)
  useEffect(() => {
    if (!window.location.pathname.startsWith('/teacher')) {
      void useSession.getState().restore()
    }
  }, [])
  return (
    // reducedMotion="user": honours prefers-reduced-motion (spec 9.4)
    <MotionConfig reducedMotion="user">
      <OfflineNotice />
      <BrowserRouter>
        <Suspense fallback={<p role="status" className="p-6 text-center text-sm text-[var(--ink-soft)]">正在加载…</p>}>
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
            <Route path="/collection" element={<RequireStudent><CollectionPage /></RequireStudent>} />
            <Route path="/books" element={<RequireStudent><SelfStudyPage /></RequireStudent>} />
            <Route path="/books/:bookId/units/:unitId" element={<RequireStudent><UnitHubPage /></RequireStudent>} />
            <Route path="/preview" element={<RequireStudent><PreviewPage /></RequireStudent>} />
            <Route path="/books/:bookId/preview" element={<RequireStudent><PreviewPage /></RequireStudent>} />
            <Route path="/books/:bookId/words" element={<RequireStudent><BookWordsPage /></RequireStudent>} />
            <Route path="/print" element={<RequireStudent><StudentPrintPage /></RequireStudent>} />
            <Route path="/test/:testId" element={<RequireStudent><BookTestPage /></RequireStudent>} />
            <Route path="/teacher/*" element={<TeacherApp />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </MotionConfig>
  )
}
