import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Brand } from '../components/Brand'
import { setUnauthorizedHandler } from '../lib/api'
import { useTeacherAuth } from './auth'
import { errMessage, TEACHER_PASSWORD_MIN_LENGTH, TeacherBaseContext, useTeacherBase } from './data'
import { AssignmentsPage } from './pages/AssignmentsPage'
import { ContentPage } from './pages/ContentPage'
import { CredentialSheetPage } from './pages/CredentialSheetPage'
import { BookTestPage } from './pages/BookTests'
import { TodayPage } from './pages/TodayPage'
import { DashboardPage } from './pages/DashboardPage'
import { TeacherPrintPage } from './pages/TeacherPrintPage'
import { DictationListPage } from './pages/DictationPages'
import { DictationReviewPage } from './pages/DictationReviewPage'
import { StudentDetailPage } from './pages/StudentDetailPage'
import { StudentsPage } from './pages/StudentsPage'
import { Field, Spinner, TButton, TextInput } from './ui'

/**
 * Teacher area (spec 8 / 13). Mount at `<Route path="/teacher/*" element={<TeacherApp />} />`.
 * All routes below are relative to the mount point.
 */
export function TeacherApp() {
  // Mount point = current pathname minus the splat matched by the parent `/teacher/*` route.
  const splat = useParams()['*'] ?? ''
  const { pathname } = useLocation()
  const base = (splat && pathname.endsWith(splat) ? pathname.slice(0, -splat.length) : pathname).replace(/\/+$/, '')
  useEffect(() => {
    // Any 401 while in the teacher area → drop the session; RequireAuth then shows the login page.
    const off = setUnauthorizedHandler(() => useTeacherAuth.getState().expire())
    void useTeacherAuth.getState().restore()
    return () => {
      off()
    }
  }, [])
  return (
    <TeacherBaseContext.Provider value={base}>
      {/* Teacher side: 44px touch targets are enough (vs 56px for kids); text is selectable. */}
      <div className="min-h-full text-ink select-text" style={{ '--hit': '44px' } as CSSProperties}>
        <Routes>
          <Route path="login" element={<LoginPage />} />
          <Route element={<RequireAuth />}>
            <Route path="credentials/:batchId?" element={<CredentialSheetPage />} />
            <Route path="print" element={<TeacherPrintPage />} />
            <Route element={<TeacherLayout />}>
              <Route index element={<Navigate to={`${base}/today`} replace />} />
              <Route path="today" element={<TodayPage />} />
              <Route path="students" element={<StudentsPage />} />
              <Route path="students/:studentId" element={<StudentDetailPage />} />
              <Route path="assign" element={<AssignmentsPage />} />
              <Route path="dictation" element={<DictationListPage />} />
              <Route path="dictation/review/:id" element={<DictationReviewPage />} />
              <Route path="content" element={<ContentPage />} />
              <Route path="data" element={<DashboardPage />} />
              <Route path="tests/:testId" element={<BookTestPage />} />
              <Route path="*" element={<Navigate to={`${base}/today`} replace />} />
            </Route>
          </Route>
        </Routes>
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
  const from = (loc.state as { from?: string } | null)?.from ?? `${base}/today`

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
      <form onSubmit={submit} className="sticker w-full max-w-sm p-7">
        <div className="mb-5 flex flex-col items-center text-center">
          <Brand />
          <h1 className="mt-2 font-display text-2xl font-semibold">教师登录</h1>
          <p className="mt-1 text-sm text-ink-soft">管理学生、布置任务、查看学习数据</p>
        </div>
        <div className="flex flex-col gap-4">
          <Field label="用户名">{(id) => <TextInput id={id} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="例如 li.laoshi" />}</Field>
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
          <p className="rounded-xl bg-sky/15 px-3 py-2 text-xs leading-relaxed text-ink-soft">老师账号由管理员创建，不开放注册。</p>
        </div>
      </form>
    </div>
  )
}

// ---------------------------------------------------------------- layout

const SECTIONS = [
  { key: 'today', label: '今日任务' },
  { key: 'students', label: '学生' },
  { key: 'assign', label: '布置任务' },
  { key: 'dictation', label: '听写' },
  { key: 'content', label: '教材内容' },
  { key: 'data', label: '数据' },
] as const

function TeacherLayout() {
  return (
    <div className="paper flex min-h-screen">
      <Sidebar />
      <div className="min-w-0 flex-1">
        <TopBar />
        <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6 xl:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

function SectionNav({ className = '' }: { className?: string }) {
  const base = useTeacherBase()
  return (
    <nav className={className}>
      {SECTIONS.map((s) => (
        <NavLink key={s.key} to={`${base}/${s.key}`} className={navCls}>
          {s.label}
        </NavLink>
      ))}
    </nav>
  )
}

const navCls = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center shrink-0 rounded-xl px-3 font-display text-base transition-colors ${isActive ? 'bg-[#e6eddf] text-[var(--brand)] border-2 border-transparent' : 'text-ink-soft hover:bg-ink/5 hover:text-ink border-2 border-transparent'}`

function UserBox() {
  const session = useTeacherAuth((s) => s.session)
  const logout = useTeacherAuth((s) => s.logout)
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0 leading-tight">
        <div className="truncate font-display">{session?.user.displayName}</div>
        <div className="truncate text-xs text-ink-soft">{session?.user.username}</div>
      </div>
      <TButton variant="quiet" onClick={() => void logout()}>
        退出
      </TButton>
    </div>
  )
}

function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-7 border-r border-[var(--line)] bg-card p-4 lg:flex print:hidden">
      <Brand label="芽芽单词 · 教师端" />
      <SectionNav className="flex flex-col gap-1" />
      <div className="mt-auto border-t-2 border-ink/10 pt-3">
        <UserBox />
      </div>
    </aside>
  )
}

function TopBar() {
  const base = useTeacherBase()
  return (
    <header className="sticky top-0 z-30 border-b-2 border-ink/10 bg-card/95 px-4 py-2 lg:hidden print:hidden">
      <div className="flex flex-wrap items-center gap-3">
        <NavLink to={`${base}/today`} end>
          <Brand />
        </NavLink>
        <div className="ml-auto">
          <UserBox />
        </div>
      </div>
      <SectionNav className="mt-2 grid grid-cols-3 gap-1 [&>a]:justify-center [&>a]:px-1 [&>a]:text-sm sm:flex sm:[&>a]:px-3" />
    </header>
  )
}
