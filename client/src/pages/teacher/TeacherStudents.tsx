import { useEffect, useState, type FormEvent } from 'react'
import {
  useCreateStudentMutation,
  useEnrollChildMutation,
  useGetTeacherCoursesQuery,
  useGetTeacherStudentsQuery,
  useResendInvitationMutation,
} from '../../store/api'
import {
  ActionFeedback,
  EmptyState,
  Panel,
  PortalDialog,
  QueryFeedback,
} from '../PortalShared'
import { useTeacherCurrency } from '../../lib/teacher-profile'
import {
  asArray,
  asObject,
  displayDate,
  idOf,
  usePortalActions,
  valueText,
} from '../portal-utils'

interface TemporaryCredential {
  learnerName: string
  parentEmail: string
  password: string
  emailSent: boolean
}

function dateTimeToUtc(value: FormDataEntryValue | null): string | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

export function TeacherStudents({ accessToken }: { accessToken: string | null }) {
  const currency = useTeacherCurrency(accessToken)
  const actions = usePortalActions()
  const students = useGetTeacherStudentsQuery(undefined, { skip: !accessToken })
  const courses = useGetTeacherCoursesQuery(undefined, { skip: !accessToken })
  const [createStudentRequest] = useCreateStudentMutation()
  const [resendInvitation] = useResendInvitationMutation()
  const [enrollChild] = useEnrollChildMutation()
  const [temporaryCredential, setTemporaryCredential] = useState<TemporaryCredential | null>(null)
  const [copyNotice, setCopyNotice] = useState<string | null>(null)
  const [emailNotice, setEmailNotice] = useState<{
    message: string
    failed: boolean
  } | null>(null)
  useEffect(() => {
    if (!copyNotice) return
    const timeout = window.setTimeout(() => setCopyNotice(null), 2_600)
    return () => window.clearTimeout(timeout)
  }, [copyNotice])

  const createStudent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setEmailNotice(null)
    const form = event.currentTarget
    const values = new FormData(form)
    const result = await actions.execute(
      () => createStudentRequest({
        parentEmail: values.get('parentEmail'),
        parentName: values.get('parentName'),
        childFirstName: values.get('childFirstName'),
        childLastName: values.get('childLastName'),
        phone: values.get('phone') || undefined,
      }).unwrap(),
      'Learner added',
    )
    if (result) {
      const response = asObject(result)
      const password = response.temporaryPassword
      const child = asObject(response.child)
      const parent = asObject(response.parent)
      const emailSent = response.emailSent === true
      const learnerName =
        `${valueText(child.firstName, '')} ${valueText(child.lastName, '')}`.trim()
      const parentEmail = valueText(parent.email, '')
      setTemporaryCredential(typeof password === 'string'
        ? { learnerName, parentEmail, password, emailSent }
        : null)
      if (typeof password !== 'string') {
        setEmailNotice({
          message: emailSent
            ? `A learner-added email was sent to ${parentEmail}.`
            : valueText(
                response.emailMessage,
                "The learner was added, but the parent couldn't be emailed.",
              ),
          failed: !emailSent,
        })
      }
      setCopyNotice(null)
      form.reset()
    }
  }

  const resendParentInvitation = async (childId: string) => {
    setEmailNotice(null)
    const result = await actions.execute(
      () => resendInvitation(childId).unwrap(),
      'One-time password reissued',
    )
    if (!result) return

    const response = asObject(result)
    const child = asObject(response.child)
    const parent = asObject(response.parent)
    const password = response.temporaryPassword
    const emailSent = response.emailSent === true
    setTemporaryCredential(typeof password === 'string'
      ? {
          learnerName:
            `${valueText(child.firstName, '')} ${valueText(child.lastName, '')}`.trim(),
          parentEmail: valueText(parent.email, ''),
          password,
          emailSent,
        }
      : null)
    setCopyNotice(null)
    await students.refetch()
  }

  const closeCredential = () => {
    setTemporaryCredential(null)
    setCopyNotice(null)
  }

  const copyCredential = async () => {
    if (!temporaryCredential) return
    try {
      await navigator.clipboard.writeText(temporaryCredential.password)
      setCopyNotice('Password copied')
    } catch {
      setCopyNotice('Select the password above and copy it manually')
    }
  }

  return (
    <div className="portal-stack">
      <Panel title="Add a learner" description="Create a parent login and link their learner to your teacher account.">
        <form className="portal-form-grid" onSubmit={createStudent}>
          <label>Parent name<input name="parentName" required maxLength={120} /></label>
          <label>Parent email<input name="parentEmail" type="email" required maxLength={254} /></label>
          <label>Phone (optional)<input name="phone" type="tel" maxLength={32} /></label>
          <label>Learner first name<input name="childFirstName" required maxLength={60} /></label>
          <label>Learner last name<input name="childLastName" required maxLength={60} /></label>
          <button type="submit" disabled={actions.busy}>{actions.busy ? 'Adding…' : 'Add learner'}</button>
        </form>
        <ActionFeedback error={actions.error} notice={actions.notice} />
        {emailNotice && (
          <p
            className={emailNotice.failed ? 'reference-request-error' : 'portal-success'}
            role={emailNotice.failed ? 'alert' : 'status'}
          >
            {emailNotice.message}
          </p>
        )}
      </Panel>

      <Panel title="Your learners" description="Only learners connected to your account appear here.">
        <QueryFeedback loading={students.isLoading} error={students.error} />
        {students.data && asArray(students.data).length === 0 && <EmptyState>No learners linked yet.</EmptyState>}
        <div className="portal-list">
          {asArray(students.data).map((link) => {
            const child = asObject(link.child)
            const parent = asObject(child.parent)
            const childId = idOf(child)
            return (
              <article className="portal-list-item portal-list-item-column" key={idOf(link)}>
                <div className="portal-list-item">
                  <div>
                    <strong>{valueText(child.firstName)} {valueText(child.lastName, '')}</strong>
                    <span>{valueText(parent.name)} · {valueText(parent.email)}</span>
                    {parent.mustChangePassword === true && (
                      <button
                        type="button"
                        className="portal-button-secondary"
                        disabled={actions.busy}
                        onClick={() => void resendParentInvitation(childId)}
                      >
                        Resend one-time password
                      </button>
                    )}
                  </div>
                  <span>{child.dateOfBirth ? `Born ${displayDate(child.dateOfBirth)}` : 'Learner profile'}</span>
                </div>
                <form
                  className="portal-inline-form"
                  onSubmit={async (event) => {
                    event.preventDefault()
                    const form = event.currentTarget
                    const values = new FormData(form)
                    const weekdays = values.getAll('weekdays').map(Number)
                    const time = String(values.get('startTime') ?? '09:00').split(':')
                    const startMinute = Number(time[0]) * 60 + Number(time[1])
                    const result = await actions.execute(
                      () => enrollChild({
                        childId,
                        body: {
                          courseId: values.get('courseId'),
                          feePerClassCents: Math.round(Number(values.get('fee')) * 100),
                          dueAt: dateTimeToUtc(values.get('dueAt')),
                          weekdays,
                          firstClassDate: values.get('firstClassDate'),
                          startMinute,
                          meetingUrl: values.get('meetingUrl') || undefined,
                        },
                      }).unwrap(),
                      'Enrollment created and classes scheduled',
                    )
                    if (result) form.reset()
                  }}
                >
                  <strong>Enroll in a course</strong>
                  <label>Course
                    <select name="courseId" required defaultValue="">
                      <option value="" disabled>Select course</option>
                      {asArray(courses.data).map((course) => (
                        <option key={idOf(course)} value={idOf(course)}>{valueText(course.title)}</option>
                      ))}
                    </select>
                  </label>
                  <label>Fee per class ({currency})<input name="fee" type="number" min="0" step="0.01" required /></label>
                  <label>First class date<input name="firstClassDate" type="date" min={new Date().toISOString().slice(0, 10)} required /></label>
                  <label>Start time<input name="startTime" type="time" defaultValue="09:00" required /></label>
                  <label>Invoice due date<input name="dueAt" type="date" /></label>
                  <label>Meeting link override<input name="meetingUrl" type="url" placeholder="Uses your profile link if blank" /></label>
                  <fieldset className="portal-weekdays">
                    <legend>Weekly days</legend>
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, index) => (
                      <label key={day}><input name="weekdays" type="checkbox" value={index} />{day}</label>
                    ))}
                  </fieldset>
                  <button type="submit" disabled={actions.busy || courses.isLoading}>
                    {actions.busy ? 'Enrolling…' : 'Enroll and schedule'}
                  </button>
                </form>
              </article>
            )
          })}
        </div>
        <QueryFeedback loading={courses.isLoading} error={courses.error} shape="none" />
        <ActionFeedback error={actions.error} notice={actions.notice} />
      </Panel>
      {temporaryCredential && (
        <PortalDialog
          variant="secret"
          onClose={closeCredential}
          labelId="one-time-password-title"
        >
          <h2 className="portal-secret-title" id="one-time-password-title">
            One-time password for {temporaryCredential.learnerName}'s parent account
          </h2>
          <p className="portal-secret-description">
            {temporaryCredential.emailSent
              ? `Login details were emailed to ${temporaryCredential.parentEmail}. `
              : 'Email could not be sent. Share this password securely with the parent. '}
            <strong>It is shown only once</strong> and can’t be viewed again.
            They’ll be asked to set their own password at first sign-in.
          </p>
          <p className="portal-secret-email">
            Sign in with: <span>{temporaryCredential.parentEmail}</span>
          </p>
          <div className="portal-secret-value" aria-label="One-time password">
            {temporaryCredential.password}
          </div>
          <div className="portal-secret-actions">
            <button type="button" className="portal-button-secondary" onClick={() => void copyCredential()}>
              Copy
            </button>
            <button type="button" onClick={closeCredential}>I’ve shared it</button>
          </div>
          {copyNotice && <div className="portal-toast" role="status">{copyNotice}</div>}
        </PortalDialog>
      )}
    </div>
  )
}
