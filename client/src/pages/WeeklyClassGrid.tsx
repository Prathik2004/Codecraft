import type { CSSProperties } from 'react'
import { asArray, asObject, getCalendarWeek, idOf, valueText, type ApiObject } from './portal-utils'

interface Props {
  role: 'TEACHER' | 'PARENT'
  sessions: unknown[]
  weekOffset: number
  onWeekChange: (offset: number) => void
  onSelect: (session: ApiObject) => void
}

function sameDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
}

function formatTime(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function statusClass(session: ApiObject): string {
  const status = valueText(session.status, '').toLowerCase()
  if (status.includes('cancel')) return 'portal-calendar-event--cancelled'
  if (status === 'completed') return 'portal-calendar-event--completed'
  return 'portal-calendar-event--scheduled'
}

function eventTitle(session: ApiObject, role: Props['role']): string {
  const lesson = asObject(session.lessonId)
  const course = asObject(session.courseId)
  if (role === 'TEACHER') {
    const child = asObject(session.childId)
    const learnerName = `${valueText(child.firstName, '')} ${valueText(child.lastName, '')}`.trim()
    return learnerName || valueText(session.title, valueText(lesson.title, 'Class'))
  }
  return valueText(session.title, valueText(lesson.title, valueText(course.title, 'Class')))
}

function eventDescription(session: ApiObject, role: Props['role']): string {
  const course = asObject(session.courseId)
  const lesson = asObject(session.lessonId)
  const number = valueText(session.number, '—')
  if (role === 'TEACHER') {
    return [valueText(course.title, 'Course'), `Class ${number}`, valueText(lesson.title, '')]
      .filter(Boolean)
      .join(' · ')
  }
  const teacher = asObject(session.teacherId)
  return [`Class ${number}`, valueText(teacher.name, 'Teacher')].join(' · ')
}

export function WeeklyClassGrid({
  role,
  sessions,
  weekOffset,
  onWeekChange,
  onSelect,
}: Props) {
  const week = getCalendarWeek(weekOffset)
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(week.start)
    date.setDate(date.getDate() + index)
    return date
  })
  const entries = asArray(sessions)
    .map((session) => ({ session, date: new Date(valueText(session.scheduledAt, '')) }))
    .filter(({ date }) => Number.isFinite(date.getTime()) && date >= week.start && date < week.end)
  const firstHour = Math.min(8, ...entries.map(({ date }) => date.getHours()))
  const lastHour = Math.max(18, ...entries.map(({ date }) => date.getHours() + 1))
  const hours = Array.from({ length: lastHour - firstHour }, (_, index) => firstHour + index)
  const weekEnd = new Date(week.end)
  weekEnd.setDate(weekEnd.getDate() - 1)
  const crossesYear = week.start.getFullYear() !== weekEnd.getFullYear()
  const weekLabel = `${week.start.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(crossesYear ? { year: 'numeric' } : {}),
  })} – ${weekEnd.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`

  return (
    <section className="portal-week-calendar" aria-label="Weekly class timetable">
      <header className="portal-week-calendar-header">
        <div>
          <h3>{weekLabel}</h3>
          <p>{entries.length} {entries.length === 1 ? 'class' : 'classes'} this week · shown in your local time</p>
        </div>
        <nav className="portal-week-calendar-nav" aria-label="Calendar weeks">
          <button type="button" className="portal-button-secondary" onClick={() => onWeekChange(weekOffset - 1)}>‹ Prev</button>
          <button type="button" className="portal-button-secondary" onClick={() => onWeekChange(0)}>This week</button>
          <button type="button" className="portal-button-secondary" onClick={() => onWeekChange(weekOffset + 1)}>Next ›</button>
        </nav>
      </header>
      {entries.length === 0 && <p className="portal-muted portal-calendar-empty">No classes scheduled this week.</p>}
      <div className="portal-week-calendar-scroll">
        <div className="portal-week-calendar-grid" style={{ '--portal-calendar-hours': hours.length } as CSSProperties}>
          <div className="portal-calendar-corner" />
          {days.map((day) => (
            <div className="portal-calendar-day" key={day.toISOString()}>
              <span>{day.toLocaleDateString(undefined, { weekday: 'short' })}</span>
              <strong>{day.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</strong>
            </div>
          ))}
          {hours.map((hour) => (
            <div className="portal-calendar-time-row" key={hour}>
              <time>{new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: 'numeric' })}</time>
              {days.map((day) => {
                const dayEntries = entries.filter(({ date }) => sameDay(date, day) && date.getHours() === hour)
                return (
                  <div className="portal-calendar-cell" key={`${day.toISOString()}-${hour}`}>
                    {dayEntries.map(({ session, date }, index) => (
                      <button
                        type="button"
                        className={`portal-calendar-event ${statusClass(session)}`}
                        key={`${idOf(session)}-${index}`}
                        onClick={() => onSelect(session)}
                        aria-label={`${eventTitle(session, role)}, ${formatTime(date)}, ${eventDescription(session, role)}`}
                      >
                        <time>{formatTime(date)}</time>
                        <strong>{eventTitle(session, role)}</strong>
                        <span>{eventDescription(session, role)}</span>
                      </button>
                    ))}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
