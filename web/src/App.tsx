import { MotionConfig } from 'motion/react'
import { lazy, Suspense, useEffect } from 'react'
import { useSession } from './lib/session'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { UnitLearnPage } from './learn/UnitLearnPage'
import { CollectionPage, HomePage, LoginPage, RequireStudent, StartPage, UnitCompletePage } from './student/pages'
import { ReviewPage } from './student/ReviewPage'
import { BookWordsPage, MyBooksPage, StudentPrintPage } from './student/books'
import { BookTestPage } from './student/BookTestPage'
import { OfflineNotice } from './components/OfflineNotice'
import { DictationPage, DictationSheetPage } from './dictation/DictationPage'
// Teacher area is code-split so students never download it.
const PreviewPage = lazy(() => import('./preview/PreviewPage').then((m) => ({ default: m.PreviewPage })))
const TeacherApp = lazy(() => import('./teacher/TeacherApp').then((m) => ({ default: m.TeacherApp })))

export function App() {
  // resume a remembered session (students stay logged in for SESSION_TTL_STUDENT, spec 10.9)
  useEffect(() => void useSession.getState().restore(), [])
  return (
    // reducedMotion="user": honours prefers-reduced-motion (spec 9.4)
    <MotionConfig reducedMotion="user">
      <OfflineNotice />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/start" element={<RequireStudent><StartPage /></RequireStudent>} />
          <Route path="/home" element={<RequireStudent><HomePage /></RequireStudent>} />
          <Route path="/review" element={<RequireStudent><ReviewPage /></RequireStudent>} />
          <Route path="/unit/:unitId" element={<RequireStudent><UnitLearnPage /></RequireStudent>} />
          <Route path="/unit/:unitId/complete" element={<RequireStudent><UnitCompletePage /></RequireStudent>} />
          <Route path="/dictation/sheet" element={<DictationSheetPage />} />
          <Route path="/dictation/:attemptId" element={<RequireStudent><DictationPage /></RequireStudent>} />
          <Route path="/collection" element={<RequireStudent><CollectionPage /></RequireStudent>} />
          <Route path="/books" element={<RequireStudent><MyBooksPage /></RequireStudent>} />
          <Route path="/preview" element={<RequireStudent><Suspense fallback={<p role="status">正在加载…</p>}><PreviewPage /></Suspense></RequireStudent>} />
          <Route path="/books/:bookId/preview" element={<RequireStudent><Suspense fallback={<p role="status">正在加载…</p>}><PreviewPage /></Suspense></RequireStudent>} />
          <Route path="/books/:bookId/words" element={<RequireStudent><BookWordsPage /></RequireStudent>} />
          <Route path="/print" element={<RequireStudent><StudentPrintPage /></RequireStudent>} />
          <Route path="/test/:testId" element={<RequireStudent><BookTestPage /></RequireStudent>} />
          <Route path="/teacher/*" element={<Suspense fallback={null}><TeacherApp /></Suspense>} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  )
}
