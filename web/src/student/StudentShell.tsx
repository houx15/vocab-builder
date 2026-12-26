import { useEffect, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Brand } from '../components/Brand'
import { Icon, type IconName } from '../components/Icon'
import { useSession } from '../lib/session'
import { isSproutKind, stageFromLeaves } from '../lib/sprout'
import { preloadWateringAssets } from '../lib/watering'

const NAV_ITEMS: readonly { to: string; icon: IconName; label: string; match: (p: string) => boolean }[] = [
  {
    to: '/home',
    icon: 'tasks',
    label: '任务',
    match: (p) => p === '/home' || p.startsWith('/review'),
  },
  {
    to: '/books',
    icon: 'selfstudy',
    label: '自学',
    match: (p) => p.startsWith('/books') || p.startsWith('/preview') || p.startsWith('/print'),
  },
  {
    to: '/growth',
    icon: 'growth',
    label: '成长',
    match: (p) => p.startsWith('/growth') || p.startsWith('/collection'),
  },
]

export function StudentShell({ children }: { children: ReactNode }) {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const student = useSession((s) => s.student)
  const garden = useSession((s) => s.garden)
  const logout = useSession((s) => s.logout)

  useEffect(() => {
    const kind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'
    preloadWateringAssets(kind, garden ? stageFromLeaves(garden.leaves) : 0)
  }, [garden])

  return (
    <div className="student-shell-v2">
      {/* Desktop / Tablet left rail (3 entries: 任务, 自学, 成长) */}
      <aside className="student-rail-v2" aria-label="学习导航">
        <div className="px-2">
          <Brand />
        </div>
        <nav className="student-nav-v2" aria-label="主导航">
          {NAV_ITEMS.map((item) => {
            const active = item.match(pathname)
            return (
              <NavLink
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={`student-nav-link ${active ? 'active' : ''}`}
              >
                <Icon name={item.icon} size={21} />
                <span>{item.label}</span>
              </NavLink>
            )
          })}
        </nav>

        <div className="student-rail-footer">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-bold text-ink">{student?.displayName}</div>
            <div className="truncate font-word text-[11.5px] text-[var(--ink-muted)] tabular-nums">
              {student?.studentNumber}
            </div>
          </div>
          <button
            type="button"
            className="student-logout-btn"
            aria-label="退出登录"
            title="退出登录"
            onClick={() => void logout().then(() => nav('/login', { replace: true }))}
          >
            <Icon name="logout" size={18} />
          </button>
        </div>
      </aside>

      {/* Main page content */}
      <div className="student-main-v2">{children}</div>

      {/* Phone bottom 3-tab bar */}
      <nav className="student-tabbar-v2" aria-label="底部导航">
        {NAV_ITEMS.map((item) => {
          const active = item.match(pathname)
          return (
            <NavLink
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={`student-tabbar-link ${active ? 'active' : ''}`}
            >
              <Icon name={item.icon} size={22} />
              <span>{item.label}</span>
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}
