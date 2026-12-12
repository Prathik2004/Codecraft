import {
  BookMarked,
  BookOpen,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  CircleHelp,
  CirclePlus,
  ClipboardCheck,
  CreditCard,
  House,
  LogOut,
  Settings,
  UsersRound,
  Clock3, GraduationCap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { AuthUser } from '../auth/auth-context'
import { useAuth } from '../auth/use-auth'
import { getErrorMessage } from '../lib/api-error'
import { useGetParentChildrenQuery, type ChildOption } from '../store/api'
import { PortalContent } from './PortalContent'
import { GmailReconnectBanner } from './teacher/TeacherSettings'

type PortalLink = {
  id: string
  label: string
  icon: LucideIcon
}

function childId(child: ChildOption): string {
  return child.id ?? child._id ?? ''
}

const teacherLinks: PortalLink[] = [
  { id: 'overview', label: 'Overview', icon: House },
  { id: 'courses', label: 'Courses', icon: BookOpen },
  { id: 'timetable', label: 'Timetable', icon: CalendarDays },
  { id: 'availability', label: 'Availability', icon: Clock3 },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'review', label: 'Review work', icon: ClipboardCheck },
  { id: 'students', label: 'Students', icon: UsersRound },
  { id: 'settings', label: 'Settings', icon: Settings },
]

const parentLinks: PortalLink[] = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'classes', label: 'Classes', icon: CalendarDays },
  { id: 'courses', label: 'My courses', icon: BookOpen },
  { id: 'book', label: 'Book a class', icon: CirclePlus },
  { id: 'homework', label: 'Homework', icon: ClipboardCheck },
  { id: 'quizzes', label: 'Quizzes', icon: CircleHelp },
  { id: 'materials', label: 'Materials', icon: BookMarked },
  { id: 'progress', label: 'Progress', icon: ChartNoAxesColumnIncreasing },
  { id: 'payments', label: 'Payments', icon: CreditCard },
]

export function PortalLayout({
  role,
  user,
}: {
  role: 'TEACHER' | 'PARENT'
  user: AuthUser
}) {
  const { logout } = useAuth()
  const { accessToken } = useAuth()
  const navigate = useNavigate()
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  // Google's consent screen sends the teacher back to /teacher?gmail=<result>.
  const [gmailResult] = useState(() => searchParams.get('gmail'))
  const [activeId, setActiveId] = useState(
    role === 'TEACHER' ? (gmailResult ? 'settings' : 'overview') : 'home',
  )
  const [selectedChildId, setSelectedChildId] = useState('')
  const teacher = role === 'TEACHER'
  const links = teacher ? teacherLinks : parentLinks
  const activeLink = links.find((link) => link.id === activeId) ?? links[0]
  const homeId = teacher ? 'overview' : 'home'
  const childrenQuery = useGetParentChildrenQuery(undefined, {
    skip: teacher || !accessToken,
  })

  useEffect(() => {
    if (!searchParams.has('gmail')) return
    const next = new URLSearchParams(searchParams)
    next.delete('gmail')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const selectedChildExists = childrenQuery.data?.some(
    (child) => childId(child) === selectedChildId,
  )
  const activeChildId = selectedChildExists
    ? selectedChildId
    : childId(childrenQuery.data?.[0] ?? { firstName: '', lastName: '' })

  const signOut = async () => {
    try {
      await logout()
      navigate('/', { replace: true })
    } catch (error) {
      setLogoutError(
        getErrorMessage(
          error,
          "Couldn't sign you out completely. Please try again.",
        ),
      )
    }
  }

  return (
    <div className="reference-portal">
      <header className="reference-portal-header">
        <Link className="reference-brand" to="/" aria-label="CodeCraft home">
          <span className="reference-brand-mark" aria-hidden="true"><GraduationCap size={18} /></span>
          <span>Codecraft Learning</span>
        </Link>
        <div className="reference-account">
          <div className="reference-account-copy">
            <strong>{user.name}</strong>
            <span>{teacher ? 'Teacher' : 'Parent'}</span>
          </div>
          <button type="button" className="reference-signout" onClick={signOut}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </header>

      <main className="reference-portal-main">
        <div className="reference-portal-content">
          <h1>{activeLink.id === homeId ? `Welcome back, ${firstName(user.name)}` : activeLink.label}</h1>
          {logoutError && <p className="reference-request-error" role="alert">{logoutError}</p>}
          {teacher && activeId !== 'settings' && (
            <GmailReconnectBanner accessToken={accessToken} onOpenSettings={() => setActiveId('settings')} />
          )}
          {!teacher && childrenQuery.data && childrenQuery.data.length > 0 && (
            <label className="portal-child-switcher">
              Learner
              <select
                value={activeChildId}
                onChange={(event) => setSelectedChildId(event.target.value)}
              >
                {childrenQuery.data.map((child) => (
                  <option value={childId(child)} key={childId(child)}>
                    {child.firstName} {child.lastName}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!teacher && childrenQuery.isError && (
            <p className="reference-request-error" role="alert">
              {getErrorMessage(
                childrenQuery.error,
                "Your learners couldn't be loaded. Try again.",
              )}
            </p>
          )}
          <PortalContent
            role={role}
            section={activeId}
            accessToken={accessToken}
            childId={activeChildId}
            user={user}
            gmailResult={activeId === 'settings' ? gmailResult : null}
          />
        </div>
      </main>

      <nav className="reference-dock" aria-label="Portal sections">
        {links.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            className={`reference-dock-item ${id === activeId ? 'active' : ''}`}
            key={id}
            aria-label={label}
            aria-current={id === activeId ? 'page' : undefined}
            onClick={() => setActiveId(id)}
          >
            <Icon size={22} strokeWidth={1.8} aria-hidden="true" />
            <span className="reference-dock-tooltip">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name
}
