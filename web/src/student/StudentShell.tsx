import type { ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Brand } from '../components/Brand'
import { Icon } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { companionName, useCompanion } from '../lib/companion'
import { useSession } from '../lib/session'

const links = [
  { to: '/home', icon: 'home', label: '学习首页' },
  { to: '/preview', icon: 'book', label: '点读预习' },
  { to: '/review', icon: 'review', label: '今日复习' },
  { to: '/collection', icon: 'book', label: '收集册' },
] as const

export function StudentShell({ children }: { children: ReactNode }) {
  const nav = useNavigate()
  const student = useSession((s) => s.student)
  const logout = useSession((s) => s.logout)
  const buddy = useCompanion()
  const home = useSession((s) => s.home)
  const currentBook = home?.books.find((b) => b.bookId === home.currentBookId)

  return (
    <div className="student-shell">
      <aside className="student-rail">
        <Brand />
        <nav className="student-nav" aria-label="学习导航">
          {links.map(({ to, icon, label }) => (
            <NavLink key={to} to={to}>
              <Icon name={icon} size={23} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="student-account">
          <NavLink to="/books" className="rail-companion rail-book" aria-label="我的书">
            <span className="rail-book-icon"><Icon name="book" size={26} /></span>
            <span><small>我的书</small><strong>{currentBook?.bookName ?? '—'}</strong></span>
            <Icon name="arrow-right" size={18} />
          </NavLink>
          <NavLink to="/start?pick=1&next=/home" className="rail-companion" aria-label="换一个伙伴">
            <Mascot size={52} mood="idle" />
            <span><small>我的伙伴</small><strong>{companionName(buddy)}</strong></span>
            <Icon name="arrow-right" size={18} />
          </NavLink>
          <div className="student-profile">
            <span className="profile-icon"><Icon name="user" size={21} /></span>
            <span className="min-w-0 flex-1">
              <strong className="block truncate">{student?.displayName}</strong>
              <small className="block truncate">学号 {student?.studentNumber}</small>
            </span>
            <button type="button" className="logout-button" aria-label="退出" title="退出" onClick={() => void logout().then(() => nav('/login'))}>
              <Icon name="logout" size={19} />
            </button>
          </div>
        </div>
      </aside>
      <div className="student-content">{children}</div>
    </div>
  )
}
