import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Brand } from '../components/Brand'
import { LoadingState } from '../components/DesignPrimitives'
import { Icon, type IconName } from '../components/Icon'
import { ACCOUNT_EVENT_KEY, api, ApiFailure, call, parseAccountEvent, setAccountMismatchHandler, setUnauthorizedHandler } from '../lib/api'
import { useTeacherAuth } from './auth'
import { errMessage, TEACHER_PASSWORD_MIN_LENGTH, TeacherBaseContext, useGroups, useStudents, useTasks, useTeacherBase } from './data'
import { OverviewPage } from './pages/OverviewPage'
import { Field, Modal, Spinner, TButton, TextInput } from './ui'
import './teacher.css'

const AssignPage = lazy(() => import('./pages/AssignPage').then((m) => ({ default: m.AssignPage })))
const BookTestPage = lazy(() => import('./pages/BookTests').then((m) => ({ default: m.BookTestPage })))
const ClassPage = lazy(() => import('./pages/ClassPage').then((m) => ({ default: m.ClassPage })))
const ContentPage = lazy(() => import('./pages/ContentPage').then((m) => ({ default: m.ContentPage })))
const CredentialSheetPage = lazy(() => import('./pages/CredentialSheetPage').then((m) => ({ default: m.CredentialSheetPage })))
const DictationReviewPage = lazy(() => import('./pages/DictationReviewPage').then((m) => ({ default: m.DictationReviewPage })))
const HistoryPage = lazy(() => import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })))
const StudentDetailPage = lazy(() => import('./pages/StudentDetailPage').then((m) => ({ default: m.StudentDetailPage })))
const StudentsPage = lazy(() => import('./pages/StudentsPage').then((m) => ({ default: m.StudentsPage })))
const TaskDetailPage = lazy(() => import('./pages/TaskDetailPage').then((m) => ({ default: m.TaskDetailPage })))
const TaskPupilPage = lazy(() => import('./pages/TaskPupilPage').then(m => ({ default: m.TaskPupilPage })))
const TaskReportPage = lazy(() => import('./pages/TaskReportPage').then((m) => ({ default: m.TaskReportPage })))
const TeacherPrintPage = lazy(() => import('./pages/TeacherPrintPage').then((m) => ({ default: m.TeacherPrintPage })))

/**
 * Teacher area (redesigned 4-tab workspace). Mounted at `/teacher/*`.
 */
export function TeacherApp() {
  const splat = useParams()['*'] ?? ''
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const base = (splat && pathname.endsWith(splat) ? pathname.slice(0, -splat.length) : pathname).replace(/\/+$/, '')

  useEffect(() => {
    const applySwitch = (nextAccount: string | null) => {
      const res = useTeacherAuth.getState().syncAccount(nextAccount)
      if (res === 'logged_out') {
        navigate(`${base}/login`, { replace: true })
      } else if (res === 'switched') {
        navigate(`${base}/data`, { replace: true })
      }
    }

    const off401 = setUnauthorizedHandler(() => {
      useTeacherAuth.getState().expire()
      navigate(`${base}/login`, { replace: true })
    })
    const offMismatch = setAccountMismatchHandler((actual) => applySwitch(actual))
    void useTeacherAuth.getState().restore()

    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== ACCOUNT_EVENT_KEY) return
      applySwitch(e.key === null ? null : parseAccountEvent(e.newValue))
    }

    // Gate 1: when a teacher tab becomes visible again, verify once who is signed in.
    // Only a clear 401 (not signed in) or another account ends the session; network/5xx errors keep the current session & drafts.
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      if (!useTeacherAuth.getState().session) return
      void call(api.GET('/auth/me')).then(
        (me) => applySwitch(`${me.user.userType}:${me.user.id}`),
        (err: unknown) => {
          if (err instanceof ApiFailure && err.status === 401) {
            applySwitch(null)
          }
        },
      )
    }

    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      off401()
      offMismatch()
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [base, navigate])

  return (
    <TeacherBaseContext.Provider value={base}>
      <div className="teacher-root select-text">
        <Suspense fallback={<div className="mx-auto max-w-[1220px] p-6"><LoadingState rows={3} /></div>}>
          <Routes>
            <Route path="login" element={<LoginPage />} />
            <Route element={<RequireAuth />}>
              <Route path="credentials/:batchId?" element={<CredentialSheetPage />} />
              <Route path="print" element={<TeacherPrintPage />} />
              <Route element={<TeacherLayout />}>
                <Route index element={<Navigate to={`${base}/data`} replace />} />
                <Route path="today" element={<Navigate to={`${base}/data`} replace />} />
                <Route path="data" element={<OverviewPage />} />
                <Route path="history" element={<HistoryPage />} />
                <Route path="groups/:groupId" element={<ClassPage />} />
                <Route path="tasks/:taskId" element={<TaskDetailPage />} />
                <Route path="tasks/:taskId/students/:studentId" element={<TaskPupilPage />} />
                <Route path="reports/:taskId" element={<TaskReportPage />} />
                <Route path="assign" element={<AssignPage />} />
                <Route path="content" element={<ContentPage />} />
                <Route path="students" element={<StudentsPage />} />
                <Route path="students/:studentId" element={<StudentDetailPage />} />
                <Route path="dictation/review/:id" element={<DictationReviewPage />} />
                <Route path="tests/:testId" element={<BookTestPage />} />
                <Route path="*" element={<Navigate to={`${base}/data`} replace />} />
              </Route>
            </Route>
          </Routes>
        </Suspense>
      </div>
    </TeacherBaseContext.Provider>
  )
}

function RequireAuth() {
  const session = useTeacherAuth((s) => s.session)
  const status = useTeacherAuth((s) => s.status)
  const base = useTeacherBase()
  const loc = useLocation()
  if (status === 'unknown') return <div className="paper min-h-screen pt-24"><Spinner /></div>
  if (!session) return <Navigate to={`${base}/login`} replace state={{ from: loc.pathname + loc.search + loc.hash }} />
  return <Outlet />
}

// ---------------------------------------------------------------- login

function LoginPage() {
  const base = useTeacherBase()
  const login = useTeacherAuth((s) => s.login)
  const session = useTeacherAuth((s) => s.session)
  const nav = useNavigate()
  const loc = useLocation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const from = (loc.state as { from?: string } | null)?.from ?? `${base}/data`

  if (session) return <Navigate to={from} replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) return setError('请输入用户名和密码')
    setBusy(true)
    setError(null)
    try {
      await login({ username: username.trim(), password })
      nav(from, { replace: true })
    } catch (err) {
      setError(errMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const longEnough = password.length >= TEACHER_PASSWORD_MIN_LENGTH
  return (
    <div className="paper flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="y-card w-full max-w-sm p-7">
        <div className="mb-5 flex flex-col items-center text-center">
          <Brand />
          <h1 className="mt-2 font-display text-2xl font-semibold">教师登录</h1>
        </div>
        <div className="flex flex-col gap-4">
          <Field label="用户名">{(id) => <TextInput id={id} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="例如 zhou.ming" />}</Field>
          <Field
            label="密码"
            error={error}
            hint={
              <span className={longEnough ? 'text-[var(--status-graduated)]' : ''}>
                {longEnough ? '✓ ' : ''}老师密码至少 {TEACHER_PASSWORD_MIN_LENGTH} 位
                {password && !longEnough ? `（当前 ${password.length} 位）` : ''}
              </span>
            }
          >
            {(id) => <TextInput id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <TButton type="submit" variant="primary" className="mt-1 w-full" disabled={busy}>
            {busy ? '登录中…' : '登录'}
          </TButton>
        </div>
      </form>
    </div>
  )
}

// ---------------------------------------------------------------- 4-tab layout

const SECTIONS: ReadonlyArray<{ key: string; label: string; shortLabel: string; icon: IconName; match: (path: string, base: string) => boolean }> = [
  {
    key: 'data',
    label: '学情',
    shortLabel: '学情',
    icon: 'overview',
    match: (p, b) =>
      p === `${b}/data` ||
      p === `${b}/history` ||
      p.startsWith(`${b}/groups/`) ||
      p.startsWith(`${b}/tasks/`) ||
      p.startsWith(`${b}/reports/`) ||
      p.startsWith(`${b}/dictation/`),
  },
  {
    key: 'assign',
    label: '布置任务',
    shortLabel: '布置',
    icon: 'assign',
    match: (p, b) => p === `${b}/assign` || p.startsWith(`${b}/tests/`),
  },
  {
    key: 'content',
    label: '教材',
    shortLabel: '教材',
    icon: 'textbook',
    match: (p, b) => p === `${b}/content`,
  },
  {
    key: 'students',
    label: '学生',
    shortLabel: '学生',
    icon: 'students',
    match: (p, b) => p === `${b}/students` || p.startsWith(`${b}/students/`),
  },
]

function TeacherLayout() {
  const base = useTeacherBase()
  const { pathname } = useLocation()
  const overview = useTasks({ view: 'desk' }).data
  const students = useStudents().data?.items
  const groups = useGroups().data?.items
  const pendingCount = overview?.pendingMark ?? 0

  return (
    <div className="t-shell">
      <aside className="t-rail print-hide" aria-label="教师导航">
        <div className="flex items-center gap-2.5 px-2">
          <img src="/favicon.svg" alt="" width={34} height={34} className="shrink-0" />
          <div className="min-w-0 leading-tight">
            <div className="truncate font-display text-[17px] font-bold text-[var(--brand)]">芽芽单词</div>
            <div className="text-[11.5px] font-medium text-[var(--ink-muted)]">教师工作台</div>
          </div>
        </div>

        <nav className="flex flex-col gap-1">
          {SECTIONS.map((s) => {
            const active = s.match(pathname, base)
            return (
              <NavLink key={s.key} to={`${base}/${s.key}`} className={`t-nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                <Icon name={s.icon} size={19} />
                <span>{s.label}</span>
                {s.key === 'data' && pendingCount > 0 && (
                  <span className="t-nav-badge tabular-nums" aria-label={`${pendingCount} 份待批改`}>
                    {pendingCount}
                  </span>
                )}
              </NavLink>
            )
          })}
        </nav>

        <div className="mt-auto border-t border-[var(--line)] pt-3">
          <UserBox studentCount={students?.length} groupCount={groups?.length} />
        </div>
      </aside>

      <div className="t-content-wrap">
        <header className="t-mobile-top print-hide">
          <NavLink to={`${base}/data`} className="flex items-center gap-2">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span className="font-display text-base font-bold text-[var(--brand)]">芽芽单词</span>
          </NavLink>
          <UserBox compact />
        </header>

        <main className="t-main">
          <Outlet />
        </main>

        <nav className="t-bottom-bar print-hide" aria-label="教师底部导航">
          {SECTIONS.map((s) => {
            const active = s.match(pathname, base)
            return (
              <NavLink key={s.key} to={`${base}/${s.key}`} className={`t-bottom-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                <Icon name={s.icon} size={20} />
                <span>{s.shortLabel}</span>
                {s.key === 'data' && pendingCount > 0 && <span className="t-bottom-dot tabular-nums">{pendingCount}</span>}
              </NavLink>
            )
          })}
        </nav>
      </div>
    </div>
  )
}

function UserBox({ studentCount, groupCount, compact = false }: { studentCount?: number; groupCount?: number; compact?: boolean }) {
  const session = useTeacherAuth((s) => s.session)
  const logout = useTeacherAuth((s) => s.logout)
  const name = session?.user.displayName ?? ''
  const initial = [...name][0] ?? '师'
  const [open, setOpen] = useState(false)
  const settings = <>
    <button type="button" className="min-h-11 min-w-11 shrink-0 text-xs font-semibold text-ink-soft" onClick={() => setOpen(true)}>设置</button>
    <Modal open={open} onClose={() => setOpen(false)} title="听写设置">
      {session?.user.automaticDictation ? <p>自动批改已开启。交卷后，听写照片会发送到阿里云百炼识别。请只拍答题区，避开姓名、学号和人脸。</p> :
        <p>自动批改未开启。听写照片由老师批改，不会自动发送到阿里云百炼。</p>}
    </Modal>
  </>
  if (compact) {
    return (
      <div className="flex items-center gap-2">
        <span className="max-w-28 truncate text-xs font-semibold text-ink">{name}</span>
        {settings}
        <button type="button" onClick={() => void logout()} className="rounded-lg px-2 py-1 text-xs font-semibold text-[var(--ink-soft)] hover:bg-[var(--bg-deep)]">
          退出
        </button>
      </div>
    )
  }
  return (
    <div className="flex items-center justify-between gap-2 px-1">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-[var(--brand-soft)] text-sm font-bold text-[var(--brand)]" aria-hidden>
          {initial}
        </span>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-[13.5px] font-bold text-ink">{name}</div>
          {studentCount != null && (
            <div className="truncate text-[11.5px] text-[var(--ink-muted)] tabular-nums">
              {studentCount} 人{groupCount ? ` · ${groupCount} 班` : ''}
            </div>
          )}
        </div>
      </div>
      {settings}
      <button type="button" onClick={() => void logout()} className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold text-[var(--ink-muted)] hover:bg-[var(--bg-deep)] hover:text-ink">
        退出
      </button>
    </div>
  )
}
