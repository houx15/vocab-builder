import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { Navigate, NavLink, Outlet, Route, Routes, useLocation, useMatch, useNavigate, useParams } from 'react-router-dom'
import { Mascot } from '../components/Mascot'
import { setUnauthorizedHandler } from '../lib/api'
import { useTeacherAuth } from './auth'
import { errMessage, TEACHER_PASSWORD_MIN_LENGTH, TeacherBaseContext, useClassList, useTeacherBase } from './data'
import { AssignmentsPage } from './pages/AssignmentsPage'
import { ClassesPage } from './pages/ClassesPage'
import { CredentialSheetPage } from './pages/CredentialSheetPage'
import { DashboardPage } from './pages/DashboardPage'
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
            <Route path="classes/:classId/credentials/:batchId?" element={<CredentialSheetPage />} />
            <Route element={<TeacherLayout />}>
              <Route index element={<Navigate to={`${base}/classes`} replace />} />
              <Route path="classes" element={<ClassesPage />} />
              <Route path="classes/:classId" element={<Navigate to="students" replace />} />
              <Route path="classes/:classId/students" element={<StudentsPage />} />
              <Route path="classes/:classId/students/:studentId" element={<StudentDetailPage />} />
              <Route path="classes/:classId/assignments" element={<AssignmentsPage />} />
              <Route path="classes/:classId/data" element={<DashboardPage />} />
              <Route path="*" element={<Navigate to={`${base}/classes`} replace />} />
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
  if (!session) return <Navigate to={`${base}/login`} replace state={{ from: loc.pathname }} />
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
  const from = (loc.state as { from?: string } | null)?.from ?? `${base}/classes`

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
          <Mascot size={88} mood="wave" />
          <h1 className="mt-2 font-display text-2xl font-semibold">教师登录</h1>
          <p className="mt-1 text-sm text-ink-soft">管理班级、布置任务、查看学习数据</p>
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
  { key: 'students', label: '学生' },
  { key: 'assignments', label: '任务' },
  { key: 'data', label: '班级数据' },
] as const

function useCurrentClass() {
  const base = useTeacherBase()
  const m = useMatch(`${base}/classes/:classId/*`)
  const classId = m?.params.classId
  const rest = m?.params['*'] ?? ''
  const section = rest.split('/')[0] || 'students'
  return { classId, section }
}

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

function ClassSwitcher({ className = '' }: { className?: string }) {
  const base = useTeacherBase()
  const nav = useNavigate()
  const classes = useClassList().data?.items ?? []
  const { classId, section } = useCurrentClass()
  const keep = SECTIONS.some((s) => s.key === section) ? section : 'students'
  return (
    <select
      aria-label="切换班级"
      className={`h-11 rounded-xl border-2 border-ink/25 bg-white px-3 font-display text-base outline-none focus:border-sky ${className}`}
      value={classId ?? ''}
      onChange={(e) => nav(e.target.value ? `${base}/classes/${e.target.value}/${keep}` : `${base}/classes`)}
    >
      <option value="">全部班级</option>
      {classes.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  )
}

const navCls = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center rounded-xl px-3 font-display text-base transition-colors ${isActive ? 'bg-sun text-ink border-2 border-ink' : 'text-ink-soft hover:bg-ink/5 hover:text-ink border-2 border-transparent'}`

function Brand() {
  return (
    <div className="flex items-center gap-2">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-ink bg-sky font-word text-lg font-bold text-ink">Aa</span>
      <div className="leading-tight">
        <div className="font-display text-base font-semibold">芽芽单词</div>
        <div className="text-xs text-ink-soft">教师端</div>
      </div>
    </div>
  )
}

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
  const base = useTeacherBase()
  const { classId } = useCurrentClass()
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-5 border-r-2 border-ink/10 bg-card/85 p-4 lg:flex print:hidden">
      <Brand />
      <nav className="flex flex-col gap-1">
        <NavLink to={`${base}/classes`} end className={navCls}>
          班级列表
        </NavLink>
      </nav>
      <div className="flex flex-col gap-2">
        <div className="px-1 text-xs font-semibold text-ink-soft">当前班级</div>
        <ClassSwitcher className="w-full" />
        {classId && (
          <nav className="mt-1 flex flex-col gap-1">
            {SECTIONS.map((s) => (
              <NavLink key={s.key} to={`${base}/classes/${classId}/${s.key}`} className={navCls}>
                {s.label}
              </NavLink>
            ))}
          </nav>
        )}
      </div>
      <div className="mt-auto border-t-2 border-ink/10 pt-3">
        <UserBox />
      </div>
    </aside>
  )
}

function TopBar() {
  const base = useTeacherBase()
  const { classId } = useCurrentClass()
  return (
    <header className="sticky top-0 z-30 border-b-2 border-ink/10 bg-card/95 px-4 py-2 lg:hidden print:hidden">
      <div className="flex flex-wrap items-center gap-3">
        <NavLink to={`${base}/classes`} end>
          <Brand />
        </NavLink>
        <ClassSwitcher className="min-w-0 flex-1 sm:max-w-60" />
        <div className="ml-auto">
          <UserBox />
        </div>
      </div>
      {classId && (
        <nav className="mt-2 flex gap-1 overflow-x-auto">
          {SECTIONS.map((s) => (
            <NavLink key={s.key} to={`${base}/classes/${classId}/${s.key}`} className={navCls}>
              {s.label}
            </NavLink>
          ))}
        </nav>
      )}
    </header>
  )
}
