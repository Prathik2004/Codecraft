import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useCancelParentClassMutation, useUpdateClassMutation } from '../store/api'
import {
  ActionFeedback,
  PortalDialog,
} from './PortalShared'
import {
  asObject,
  displayDate,
  idOf,
  usePortalActions,
  valueText,
  safeHref,
} from './portal-utils'

interface Props {
  role: 'TEACHER' | 'PARENT'
  session: Record<string, unknown> | null
  onClose: () => void
}

function toUtc(value: string): string {
  return new Date(value).toISOString()
}

export function SessionDialog({ role, session, onClose }: Props) {
  const actions = usePortalActions()
  const [newTime, setNewTime] = useState('')
  const [newLink, setNewLink] = useState('')
  const [updateClassRequest] = useUpdateClassMutation()
  const [cancelParentClassRequest] = useCancelParentClassMutation()
  if (!session) return null

  const teacherView = role === 'TEACHER'
  const child = asObject(session.childId)
  const teacher = asObject(session.teacherId)
  const course = asObject(session.courseId)
  const lesson = asObject(session.lessonId)
  const scheduled = session.status === 'SCHEDULED'
  const classId = idOf(session)
  const meetingUrl = safeHref(session.meetingUrl, '')
  const title = valueText(
    session.title,
    valueText(lesson.title, valueText(course.title, 'Class')),
  )
  const learnerName = `${valueText(child.firstName, '')} ${valueText(child.lastName, '')}`.trim()
  const teacherTimeZone = valueText(teacher.timeZone, '')
  const meetingProvider = meetingUrl.includes('zoom.') ? 'Zoom' : 'Google Meet'

  const updateClass = async (body: Record<string, unknown>, message: string) => {
    const result = await actions.execute(
      () => updateClassRequest({ classId, body }).unwrap(),
      message,
    )
    if (result) onClose()
  }

  const cancelClass = async () => {
    const result = await actions.execute(
      () => teacherView
        ? updateClassRequest({ classId, body: { status: 'CANCELLED' } }).unwrap()
        : cancelParentClassRequest(classId).unwrap(),
      'Class cancelled',
    )
    if (result) onClose()
  }

  return (
    <PortalDialog
      variant="standard"
      onClose={onClose}
      labelId="session-dialog-title"
    >
      <header className="portal-session-header">
        <div>
          <span className="portal-session-number">Class {valueText(session.number, '—')}</span>
          <h2 id="session-dialog-title">{title}</h2>
        </div>
        <span className={`portal-status-chip portal-status-chip--${String(session.status).toLowerCase()}`}>
          {valueText(session.status)}
        </span>
      </header>

      <div className="portal-session-details">
        <div>
          <span>{teacherView ? 'Student' : 'Mentor'}</span>
          <strong>{teacherView ? learnerName : valueText(teacher.name)}</strong>
        </div>
        <div>
          <span>Course</span>
          <strong>{valueText(course.title)}</strong>
        </div>
        <div>
          <span>When</span>
          <strong>{displayDate(session.scheduledAt)}</strong>
        </div>
        {!teacherView && teacherTimeZone && (
          <div>
            <span>Mentor’s time</span>
            <strong>{displayDate(session.scheduledAt, teacherTimeZone)} · {teacherTimeZone}</strong>
          </div>
        )}
      </div>

      {scheduled && (
        <section className="portal-session-link">
          <span>Live class room</span>
          <p className="portal-session-hint">Opens 30 minutes before the class. Video, shared code editor, lesson slides, whiteboard and chat, right here in Codecraft.</p>
          <Link className="portal-button-link" to={`/live/${encodeURIComponent(classId)}`}>
            Join live class
          </Link>
        </section>
      )}

      {!scheduled && (
        <section className="portal-session-link">
          <span>After the class</span>
          <Link className="portal-button-link" to={`/live/${encodeURIComponent(classId)}/timeline`}>
            View class timeline
          </Link>
        </section>
      )}

      {meetingUrl && (
        <section className="portal-session-link">
          <span>{meetingProvider} link</span>
          <a href={meetingUrl} target="_blank" rel="noreferrer">{meetingUrl}</a>
          {!teacherView && scheduled && (
            <a className="portal-button-link" href={meetingUrl} target="_blank" rel="noreferrer">
              Join on {meetingProvider}
            </a>
          )}
        </section>
      )}

      {teacherView && scheduled && (
        <>
          <form
            className="portal-modal-form"
            onSubmit={(event) => {
              event.preventDefault()
              if (!newTime) return
              void updateClass({
                scheduledAt: toUtc(newTime),
                ...(newLink ? { meetingUrl: newLink } : {}),
              }, 'Class rescheduled')
            }}
          >
            <label>Reschedule to<input
              type="datetime-local"
              value={newTime}
              onChange={(event) => setNewTime(event.target.value)}
              required
            /></label>
            <label>Meeting link (optional)<input
              type="url"
              value={newLink}
              onChange={(event) => setNewLink(event.target.value)}
              placeholder="Keep the current link if blank"
            /></label>
            <button type="submit" disabled={actions.busy}>Reschedule class</button>
          </form>
          <label className="portal-field">Attendance
            <select
              value={valueText(session.attendance, 'NOT_RECORDED')}
              onChange={(event) => void updateClass(
                { attendance: event.target.value },
                'Attendance updated',
              )}
            >
              <option value="NOT_RECORDED">Not recorded</option>
              <option value="PRESENT">Present</option>
              <option value="LATE">Late</option>
              <option value="ABSENT">Absent</option>
            </select>
          </label>
        </>
      )}

      <div className="portal-modal-actions">
        {teacherView && scheduled && (
          <button type="button" className="portal-button-secondary" disabled={actions.busy} onClick={() => void updateClass(
            {
              status: 'COMPLETED',
              attendance: session.attendance === 'NOT_RECORDED' ? 'PRESENT' : session.attendance,
            },
            'Class marked complete; payment added',
          )}>Mark completed</button>
        )}
        {scheduled && (
          <button type="button" className="portal-button-danger" disabled={actions.busy} onClick={() => void cancelClass()}>
            Cancel class
          </button>
        )}
        <button type="button" className="portal-modal-close" onClick={onClose}>Close</button>
      </div>
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </PortalDialog>
  )
}
