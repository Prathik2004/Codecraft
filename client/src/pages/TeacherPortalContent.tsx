import { useEffect, useState, type FormEvent } from 'react'
import { LearningSceneLoader } from '../components/LearningSceneLoader'
import type { AuthUser } from '../auth/auth-context'
import {
  useAddAvailabilityMutation,
  useAddLessonResourceMutation,
  useCreateCourseMutation,
  useCreateLessonMutation,
  useCreateModuleMutation,
  useCreateQuizMutation,
  useCreateStudentMutation,
  useDeleteQuizMutation,
  useEnrollChildMutation,
  useEvaluateSubmissionMutation,
  useGetReviewWorkQuery,
  useGetTeacherAvailabilityQuery,
  useGetTeacherClassesQuery,
  useGetTeacherCoursesQuery,
  useGetTeacherCurriculumQuery,
  useGetTeacherDashboardQuery,
  useGetTeacherPaymentsQuery,
  useGetTeacherProfileQuery,
  useGetTeacherQuizzesQuery,
  useGetTeacherStudentsQuery,
  useRemoveAvailabilityMutation,
  useResendInvitationMutation,
  useUpdateLessonMutation,
  useUpdatePaymentMutation,
  useUpdateQuizMutation,
  useUpdateTeacherProfileMutation,
  useUploadLessonAssetMutation,
} from '../store/api'
import { ActionFeedback, EmptyState, Panel, PortalDialog, QueryFeedback } from './PortalShared'
import { FileDropzone } from '../components/FileDropzone'
import { QuizBuilder, type QuizDraft } from '../components/QuizBuilder'
import { SessionDialog } from './SessionDialog'
import { WeeklyClassGrid } from './WeeklyClassGrid'
import { ListSkeleton, StatsSkeleton } from '../components/Skeleton'
import { CURRENCIES, timeZoneOptions } from '../lib/currency'
import { useTeacherCurrency } from '../lib/teacher-profile'
import {
  asArray,
  asObject,
  displayDate,
  displayMoney,
  getCalendarWeek,
  idOf,
  usePortalActions,
  valueText,
} from './portal-utils'
import type { ApiObject } from './portal-utils'

interface Props {
  section: string
  accessToken: string | null
  user: AuthUser
}

interface TemporaryCredential {
  learnerName: string
  parentEmail: string
  password: string
  emailSent: boolean
}

/** A saved quiz as the quiz builder edits it. */
function quizDraftOf(quiz: ApiObject): QuizDraft {
  return {
    title: valueText(quiz.title, ''),
    questions: asArray(quiz.questions).map((question) => ({
      prompt: valueText(question.prompt, ''),
      choices: Array.isArray(question.choices) ? question.choices.map(String) : [],
      correctChoice: Number(question.correctChoice) || 0,
    })),
  }
}

function dateTimeToUtc(value: FormDataEntryValue | null): string | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

export function TeacherPortalContent(props: Props) {
  switch (props.section) {
    case 'overview':
      return <TeacherOverview accessToken={props.accessToken} />
    case 'courses':
      return <TeacherCourses accessToken={props.accessToken} />
    case 'students':
      return <TeacherStudents accessToken={props.accessToken} />
    case 'timetable':
      return <TeacherTimetable accessToken={props.accessToken} />
    case 'availability':
      return <TeacherAvailability accessToken={props.accessToken} />
    case 'payments':
      return <TeacherPayments accessToken={props.accessToken} />
    case 'review':
      return <TeacherReview accessToken={props.accessToken} />
    default:
      return <EmptyState>Choose a workspace section from the navigation.</EmptyState>
  }
}

function TeacherOverview({ accessToken }: { accessToken: string | null }) {
  const currency = useTeacherCurrency(accessToken)
  const query = useGetTeacherDashboardQuery(undefined, { skip: !accessToken })
  const data = asObject(query.data)
  const stats = asObject(data.stats)
  const upcoming = asArray(data.upcoming)
  const courses = asArray(data.courses)

  return (
    <div className="portal-stack">
      <QueryFeedback loading={false} error={query.error} />
      <section className="reference-progress-scene" aria-label="Animated course bookshelf">
        <span className="reference-scene-label">YOUR TEACHING LIBRARY</span>
        <LearningSceneLoader variant="login" />
        <span className="reference-scene-note">Your courses and learners, all in one place.</span>
      </section>
      {query.isLoading && (
        <>
          <StatsSkeleton />
          <Panel title="Upcoming classes" description="Your next scheduled sessions"><ListSkeleton rows={2} /></Panel>
        </>
      )}
      {query.data !== undefined && query.data !== null && (
        <>
          <section className="reference-stats" aria-label="Teacher overview">
            <article className="reference-stat"><span>Students</span><strong>{valueText(stats.students, '0')}</strong></article>
            <article className="reference-stat"><span>Upcoming classes</span><strong>{valueText(stats.upcomingClasses, '0')}</strong></article>
            <article className="reference-stat"><span>Work to review</span><strong>{valueText(stats.toReview, '0')}</strong></article>
            <article className="reference-stat"><span>Outstanding</span><strong>{displayMoney(stats.outstandingCents, currency)}</strong></article>
          </section>
          <Panel title="Upcoming classes" description="Your next scheduled sessions">
            {upcoming.length === 0 ? <EmptyState>No upcoming classes yet. Enroll a learner and add a schedule.</EmptyState> : (
              <div className="portal-list">
                {upcoming.map((item) => {
                  const child = asObject(item.childId)
                  const course = asObject(item.courseId)
                  return (
                    <article className="portal-list-item" key={idOf(item)}>
                      <div>
                        <strong>{valueText(course.title, 'Class')}</strong>
                        <span>{valueText(child.firstName)} {valueText(child.lastName, '')}</span>
                      </div>
                      <time>{displayDate(item.scheduledAt)}</time>
                    </article>
                  )
                })}
              </div>
            )}
          </Panel>
          <Panel title="Your courses" description="Courses assigned to your teaching workspace">
            {courses.length === 0 ? <EmptyState>Create a course to get started.</EmptyState> : (
              <div className="portal-card-grid">
                {courses.map((course) => (
                  <article className="portal-card" key={idOf(course)}>
                    <strong>{valueText(course.title)}</strong>
                    <p>{valueText(course.description, 'No description')}</p>
                    <span>{valueText(course.classCount, '—')} classes</span>
                  </article>
                ))}
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  )
}

function TeacherStudents({ accessToken }: { accessToken: string | null }) {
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

export function TeacherCourses({ accessToken }: { accessToken: string | null }) {
  const actions = usePortalActions()
  const courses = useGetTeacherCoursesQuery(undefined, { skip: !accessToken })
  const [createCourseRequest] = useCreateCourseMutation()
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const courseId = selectedCourseId
  const curriculum = useGetTeacherCurriculumQuery(courseId, { skip: !accessToken || !courseId })

  const createCourse = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const result = await actions.execute(
      () => createCourseRequest({
        title: values.get('title'),
        description: values.get('description'),
        classCount: Number(values.get('classCount')),
      }).unwrap(),
      'Course created',
    )
    if (result) {
      form.reset()
      setSelectedCourseId(idOf(result))
    }
  }

  return (
    <div className="portal-stack">
      <Panel title="Create a course" description="Set a course name and class count before enrolling learners.">
        <form className="portal-form-grid" onSubmit={createCourse}>
          <label>Course name<input name="title" required minLength={2} maxLength={160} /></label>
          <label>Number of classes<input name="classCount" type="number" min="1" max="200" required /></label>
          <label className="portal-form-wide">Description<textarea name="description" rows={3} maxLength={4000} required placeholder="What students will learn in this course" /></label>
          <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Create course'}</button>
        </form>
        <ActionFeedback error={actions.error} notice={actions.notice} />
      </Panel>
      <Panel title="Courses & activities">
        <QueryFeedback loading={courses.isLoading} error={courses.error} shape="accordion" />
        {courses.data && asArray(courses.data).length === 0 && <EmptyState>No courses yet.</EmptyState>}
        <div className="portal-course-accordion-list">
          {asArray(courses.data).map((course) => (
            <article className={`portal-course-accordion ${courseId === idOf(course) ? 'is-open' : ''}`} key={idOf(course)}>
              <button
                type="button"
                className="portal-course-trigger"
                aria-expanded={courseId === idOf(course)}
                aria-controls={`teacher-course-${idOf(course)}`}
                onClick={() => setSelectedCourseId(courseId === idOf(course) ? '' : idOf(course))}
              >
                <span className="portal-course-trigger-copy">
                  <strong>{valueText(course.title)}</strong>
                  <span>{valueText(course.classCount, '—')} planned classes · {valueText(course.description, 'Course')}</span>
                </span>
                <span className="portal-course-chevron" aria-hidden="true">{courseId === idOf(course) ? '−' : '+'}</span>
              </button>
              {courseId === idOf(course) && (
                <div className="portal-course-content" id={`teacher-course-${idOf(course)}`}>
                  <CourseCurriculum
                    accessToken={accessToken}
                    courseId={courseId}
                    curriculum={curriculum}
                    actions={actions}
                  />
                </div>
              )}
            </article>
          ))}
        </div>
      </Panel>
    </div>
  )
}

function CourseCurriculum({
  accessToken,
  courseId,
  curriculum,
  actions,
}: {
  accessToken: string | null
  courseId: string
  curriculum: { data?: unknown; isLoading: boolean; error?: unknown }
  actions: ReturnType<typeof usePortalActions>
}) {
  const [lessonEditor, setLessonEditor] = useState<{ module: ApiObject; lesson?: ApiObject; classNumber: number } | null>(null)
  const [creatingDefaultContainer, setCreatingDefaultContainer] = useState(false)
  const data = asObject(curriculum.data)
  const course = asObject(data.course)
  const modules = asArray(data.modules)
  const quizzes = useGetTeacherQuizzesQuery(undefined, { skip: !accessToken })
  const [createModule] = useCreateModuleMutation()
  const [createLesson] = useCreateLessonMutation()
  const [updateLesson] = useUpdateLessonMutation()
  const [uploadLessonAsset] = useUploadLessonAssetMutation()
  const [addLessonResource] = useAddLessonResourceMutation()
  const [createQuiz] = useCreateQuizMutation()
  const [updateQuiz] = useUpdateQuizMutation()
  const [deleteQuiz] = useDeleteQuizMutation()
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null)
  const [deletingQuizId, setDeletingQuizId] = useState<string | null>(null)
  useEffect(() => {
    if (
      curriculum.isLoading
      || curriculum.data === undefined
      || modules.length > 0
      || creatingDefaultContainer
    ) return
    setCreatingDefaultContainer(true)
    // Saving the module refreshes the curriculum on its own.
    void createModule({ courseId, body: { title: 'Course classes', position: 0 } })
      .unwrap()
      .catch(() => undefined)
      .finally(() => setCreatingDefaultContainer(false))
  }, [courseId, createModule, curriculum, creatingDefaultContainer, modules.length])
  const classEntries = modules.flatMap((module) =>
    asArray(module.lessons).map((lesson) => ({ module, lesson })),
  )
  const requestedClassCount = Number(course.classCount)
  const plannedClassCount = Math.max(
    Number.isInteger(requestedClassCount) && requestedClassCount > 0 ? requestedClassCount : 0,
    classEntries.length,
  )
  const classSlots = Array.from({ length: plannedClassCount }, (_, index) => ({
    ...classEntries[index],
    module: classEntries[index]?.module ?? modules[modules.length - 1],
    classNumber: index + 1,
  }))
  const editorLessonId = lessonEditor?.lesson ? idOf(lessonEditor.lesson) : ''
  const classQuizzes = asArray(quizzes.data).filter(
    (quiz) => idOf(quiz.lessonId) === editorLessonId,
  )

  const saveLesson = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!lessonEditor) return
    const form = event.currentTarget
    const values = new FormData(form)
    const body = {
      title: values.get('title'),
      position: Number(values.get('position')),
      homeworkInstruction: values.get('homeworkInstruction') || undefined,
      expectedResult: values.get('expectedResult') || undefined,
      starterCode: values.get('starterCode') || undefined,
      codingLanguage: values.get('codingLanguage') || undefined,
    }
    const lessonId = lessonEditor.lesson ? idOf(lessonEditor.lesson) : null
    const savedLesson = await actions.execute(
      () => lessonId
        ? updateLesson({ lessonId, body }).unwrap()
        : createLesson({ moduleId: idOf(lessonEditor.module), body }).unwrap(),
      lessonId ? 'Class details saved' : 'Class created',
    )
    if (!savedLesson) return

    const savedLessonId = idOf(savedLesson)
    setLessonEditor({
      module: lessonEditor.module,
      lesson: savedLesson,
      classNumber: lessonEditor.classNumber,
    })
    const uploads = [
      { file: values.get('slidesFile'), kind: 'slides' },
      { file: values.get('expectedImageFile'), kind: 'expected-image' },
    ].filter(
      (upload): upload is { file: File; kind: string } =>
        upload.file instanceof File && upload.file.size > 0,
    )
    for (const upload of uploads) {
      const result = await actions.execute(
        () => uploadLessonAsset({ lessonId: savedLessonId, file: upload.file, kind: upload.kind }).unwrap(),
        upload.kind === 'slides' ? 'Slides uploaded' : 'Expected image uploaded',
      )
      if (!result) return
      const inputName = upload.kind === 'slides' ? 'slidesFile' : 'expectedImageFile'
      const fileInput = form.elements.namedItem(inputName)
      if (fileInput instanceof HTMLInputElement) {
        fileInput.value = ''
        // Tell the drop area the file is gone so it stops showing it.
        fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }
  }

  return (
    <div className="portal-curriculum">
      <h3>{valueText(course.title)} classes</h3>
      <QueryFeedback loading={curriculum.isLoading} error={curriculum.error} />
      {modules.length === 0 ? (
        curriculum.data !== undefined && <EmptyState>Preparing classes for this course…</EmptyState>
      ) : classSlots.length === 0 ? (
        <EmptyState>Set a class count to add class details to this course.</EmptyState>
      ) : (
        <div className="portal-teacher-class-grid">
          {classSlots.map(({ module, lesson, classNumber }) => (
            <article className="portal-teacher-class-slot" key={idOf(lesson) || `${idOf(module)}-${classNumber}`}>
              <button
                type="button"
                className="portal-teacher-class-card"
                onClick={() => module && setLessonEditor({ module, lesson, classNumber })}
                disabled={!module}
              >
                <span className="portal-parent-class-number">CLASS {String(classNumber).padStart(2, '0')}</span>
                <strong>{valueText(lesson?.title, `Class ${classNumber}`)}</strong>
                <span className="portal-teacher-class-action">{lesson ? 'Edit class details' : '＋ Add class details'}</span>
              </button>
              {lesson && (
                <details className="portal-class-resources">
                  <summary>Resources ({asArray(lesson.resources).length})</summary>
                  <div className="portal-class-resource-list">
                    {asArray(lesson.resources).map((resource) => (
                      <a key={idOf(resource)} href={valueText(resource.url, '#')} target="_blank" rel="noreferrer">
                        {valueText(resource.title)} ({valueText(resource.type)})
                      </a>
                    ))}
                    <form
                      className="portal-inline-form"
                      onSubmit={async (event) => {
                        event.preventDefault()
                        const form = event.currentTarget
                        const values = new FormData(form)
                        const result = await actions.execute(
                          () => addLessonResource({
                            lessonId: idOf(lesson),
                            body: {
                              title: values.get('resourceTitle'),
                              type: values.get('resourceType'),
                              url: values.get('resourceUrl'),
                            },
                          }).unwrap(),
                          'Resource added',
                        )
                        if (result) form.reset()
                      }}
                    >
                      <label>Resource title<input name="resourceTitle" required /></label>
                      <label>Type<select name="resourceType"><option>PDF</option><option>PPT</option><option>VIDEO</option><option>CODE</option><option>LINK</option></select></label>
                      <label>HTTPS URL<input name="resourceUrl" type="url" required /></label>
                      <button type="submit" disabled={actions.busy}>Add resource</button>
                    </form>
                  </div>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
      {lessonEditor && (
        <PortalDialog
          variant="wide"
          onClose={() => setLessonEditor(null)}
          labelId="class-editor-title"
        >
          <header className="portal-modal-header">
            <div>
              <span>{valueText(course.title)} · Class {lessonEditor.classNumber}</span>
              <h2 id="class-editor-title">{lessonEditor.lesson ? 'Edit class details' : 'Add class details'}</h2>
            </div>
            <button type="button" className="portal-button-secondary" onClick={() => setLessonEditor(null)}>Done</button>
          </header>
          <form className="portal-modal-form" onSubmit={(event) => void saveLesson(event)}>
            <label>Class name<input
              name="title"
              defaultValue={valueText(lessonEditor.lesson?.title, '')}
              placeholder="e.g. Introduction to HTML"
              minLength={2}
              maxLength={160}
              required
            /></label>
            <label>Position<input
              name="position"
              type="number"
              min="0"
              defaultValue={valueText(
                lessonEditor.lesson?.position,
                String(asArray(lessonEditor.module.lessons).length),
              )}
              required
            /></label>
            <label>Homework instruction<textarea
              name="homeworkInstruction"
              rows={4}
              defaultValue={valueText(lessonEditor.lesson?.homeworkInstruction, '')}
              placeholder="What should the learner do?"
            /></label>
            <label>Expected result<textarea
              name="expectedResult"
              rows={3}
              defaultValue={valueText(lessonEditor.lesson?.expectedResult, '')}
            /></label>
            <FileDropzone
              name="slidesFile"
              label="Slides"
              typeLabel="PDF or PowerPoint file"
              accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            />
            {asArray(lessonEditor.lesson?.resources)
              .filter((resource) => ['PDF', 'PPT', 'DOCUMENT'].includes(valueText(resource.type)))
              .map((resource) => (
                <a key={idOf(resource)} href={valueText(resource.url, '#')} target="_blank" rel="noreferrer">
                  Current slides: {valueText(resource.title)}
                </a>
              ))}
            <FileDropzone
              name="expectedImageFile"
              label="Expected result photo"
              typeLabel="JPG, PNG or WebP image"
              icon="image"
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            />
            {typeof lessonEditor.lesson?.expectedImageUrl === 'string' && (
              <a className="portal-expected-image-link" href={lessonEditor.lesson.expectedImageUrl} target="_blank" rel="noreferrer">
                <img
                  className="portal-expected-image"
                  src={lessonEditor.lesson.expectedImageUrl}
                  alt="Current expected result"
                />
              </a>
            )}
            <label>Starter code<textarea
              name="starterCode"
              rows={4}
              defaultValue={valueText(lessonEditor.lesson?.starterCode, '')}
            /></label>
            <label>Language<select
              name="codingLanguage"
              defaultValue={valueText(lessonEditor.lesson?.codingLanguage, '')}
            >
              <option value="">Not a coding task</option>
              <option value="html-css">HTML/CSS</option>
              <option value="javascript">JavaScript</option>
              <option value="python">Python</option>
            </select></label>
            <p className="portal-modal-hint">Save to make class details visible to enrolled learners.</p>
            <ActionFeedback error={actions.error} notice={actions.notice} />
            <div className="portal-modal-actions">
              <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Save class'}</button>
            </div>
          </form>
          {lessonEditor.lesson && (
            <div className="portal-class-activities">
              <section>
                <h3>Quizzes</h3>
                <QuizBuilder
                  busy={actions.busy}
                  onSubmit={async (quiz) => Boolean(await actions.execute(
                    () => createQuiz({
                      courseId,
                      lessonId: idOf(lessonEditor.lesson),
                      title: quiz.title,
                      questions: quiz.questions,
                    }).unwrap(),
                    `Quiz created with ${quiz.questions.length} question${quiz.questions.length === 1 ? '' : 's'}`,
                  ))}
                />
                <QueryFeedback loading={quizzes.isLoading} error={quizzes.error} />
                {classQuizzes.length === 0
                  ? <p className="portal-modal-hint">No quizzes for this class yet.</p>
                  : (
                    <div className="portal-list">
                      {classQuizzes.map((quiz) => {
                        const quizId = idOf(quiz)
                        const questionCount = asArray(quiz.questions).length
                        if (editingQuizId === quizId) {
                          return (
                            <article className="portal-list-item portal-list-item-column" key={quizId}>
                              <strong>Edit {valueText(quiz.title, 'quiz')}</strong>
                              <QuizBuilder
                                busy={actions.busy}
                                initial={quizDraftOf(quiz)}
                                onCancel={() => setEditingQuizId(null)}
                                onSubmit={async (draft) => {
                                  const saved = await actions.execute(
                                    () => updateQuiz({ quizId, body: { title: draft.title, questions: draft.questions } }).unwrap(),
                                    'Quiz saved',
                                  )
                                  if (saved) setEditingQuizId(null)
                                  return Boolean(saved)
                                }}
                              />
                            </article>
                          )
                        }
                        return (
                          <article className="portal-list-item portal-list-item-column" key={quizId}>
                            <div className="portal-list-item">
                              <div>
                                <strong>{valueText(quiz.title)}</strong>
                                <span>{questionCount} question{questionCount === 1 ? '' : 's'}</span>
                              </div>
                              {deletingQuizId !== quizId && (
                                <div className="portal-actions-row">
                                  <button
                                    type="button"
                                    className="portal-button-secondary"
                                    disabled={actions.busy}
                                    onClick={() => {
                                      setDeletingQuizId(null)
                                      setEditingQuizId(quizId)
                                    }}
                                  >
                                    Edit quiz
                                  </button>
                                  <button
                                    type="button"
                                    className="portal-button-danger"
                                    disabled={actions.busy}
                                    onClick={() => setDeletingQuizId(quizId)}
                                  >
                                    Delete quiz
                                  </button>
                                </div>
                              )}
                            </div>
                            {deletingQuizId === quizId && (
                              <div className="portal-list-item" role="group" aria-label={`Confirm deleting ${valueText(quiz.title, 'quiz')}`}>
                                <span>Delete “{valueText(quiz.title, 'this quiz')}”? Learners will no longer see it. Scores already given are kept.</span>
                                <div className="portal-actions-row">
                                  <button
                                    type="button"
                                    className="portal-button-secondary"
                                    disabled={actions.busy}
                                    onClick={() => setDeletingQuizId(null)}
                                  >
                                    Keep quiz
                                  </button>
                                  <button
                                    type="button"
                                    className="portal-button-danger"
                                    disabled={actions.busy}
                                    onClick={async () => {
                                      const deleted = await actions.execute(
                                        () => deleteQuiz(quizId).unwrap(),
                                        'Quiz deleted',
                                      )
                                      if (deleted) setDeletingQuizId(null)
                                    }}
                                  >
                                    {actions.busy ? 'Deleting…' : 'Delete quiz'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </article>
                        )
                      })}
                    </div>
                  )}
              </section>
            </div>
          )}
        </PortalDialog>
      )}
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </div>
  )
}

function TeacherTimetable({ accessToken }: { accessToken: string | null }) {
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null)
  const [weekOffset, setWeekOffset] = useState(0)
  const week = getCalendarWeek(weekOffset)
  const classes = useGetTeacherClassesQuery({ from: week.from, to: week.to }, { skip: !accessToken })
  const selectedSession = asArray(classes.data).find(
    (session) => idOf(session) === selectedClassId,
  ) ?? null
  return (
    <Panel title="Timetable" description="Select a class to review its details, attendance, and meeting information.">
      <QueryFeedback loading={classes.isLoading} error={classes.error} shape="calendar" />
      {classes.data !== undefined && (
        <WeeklyClassGrid
          role="TEACHER"
          sessions={asArray(classes.data)}
          weekOffset={weekOffset}
          onWeekChange={setWeekOffset}
          onSelect={(session) => setSelectedClassId(idOf(session))}
        />
      )}
      {selectedSession && (
        <SessionDialog
          role="TEACHER"
          session={selectedSession}
          onClose={() => setSelectedClassId(null)}
        />
      )}
    </Panel>
  )
}

export function TeacherAvailability({ accessToken, hideProfile = false }: { accessToken: string | null; hideProfile?: boolean }) {
  const actions = usePortalActions()
  const profile = useGetTeacherProfileQuery(undefined, { skip: !accessToken })
  const availability = useGetTeacherAvailabilityQuery(undefined, { skip: !accessToken })
  const [updateProfile] = useUpdateTeacherProfileMutation()
  const [addAvailability] = useAddAvailabilityMutation()
  const [removeAvailability] = useRemoveAvailabilityMutation()
  const [meetingUrl, setMeetingUrl] = useState('')
  const [timeZone, setTimeZone] = useState('')
  const [currency, setCurrency] = useState('')
  const [availabilityMode, setAvailabilityMode] = useState<'weekly' | 'date' | 'range'>('weekly')
  const [selectedDays, setSelectedDays] = useState<number[]>([1])
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('10:00')
  const profileData = asObject(profile.data)
  const activeMeetingUrl = meetingUrl || valueText(profileData.meetingUrl, '')
  const activeTimeZone = timeZone || valueText(profileData.timeZone, 'UTC')
  const activeCurrency = currency || valueText(profileData.currency, 'USD')
  const todayIso = new Date().toISOString().slice(0, 10)
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const toMinute = (value: string) => {
    const [hours, minutes] = value.split(':').map(Number)
    return hours * 60 + minutes
  }
  const timeText = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
  const setWindowLength = (hours: number) => {
    const from = toMinute(startTime)
    const total = Math.min(from + hours * 60, 23 * 60 + 59)
    setEndTime(timeText(total))
  }
  const setTimePreset = (from: string, to: string) => {
    setStartTime(from)
    setEndTime(to)
  }

  return (
    <div className="portal-stack">
      {!hideProfile && <Panel title="Teacher profile" description="Set your meeting link, time zone and the currency used for every fee and payment.">
        <QueryFeedback loading={profile.isLoading} error={profile.error} shape="form" />
        {profile.data !== undefined && profile.data !== null && (
          <form
            className="portal-form-grid"
            onSubmit={async (event) => {
              event.preventDefault()
              const result = await actions.execute(
                () => updateProfile({
                  meetingUrl: activeMeetingUrl,
                  timeZone: activeTimeZone,
                  currency: activeCurrency,
                }).unwrap(),
                'Profile settings saved',
              )
              if (result) {
                setMeetingUrl('')
                setTimeZone('')
                setCurrency('')
              }
            }}
          >
            <label>Google Meet or Zoom link<input type="url" value={activeMeetingUrl} onChange={(event) => setMeetingUrl(event.target.value)} required /></label>
            <label>Time zone<select value={activeTimeZone} onChange={(event) => setTimeZone(event.target.value)}>{timeZoneOptions(activeTimeZone).map((zone) => <option key={zone} value={zone}>{zone.replace(/_/g, ' ')}</option>)}</select></label>
            <label>Currency for fees and payments<select value={activeCurrency} onChange={(event) => setCurrency(event.target.value)}>{CURRENCIES.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label>
            <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Save profile'}</button>
          </form>
        )}
      </Panel>}
      <Panel title="Availability" description="Create recurring or date-specific one-hour booking windows.">
        <form
          className="portal-availability-form"
          onSubmit={async (event) => {
            event.preventDefault()
            if (toMinute(endTime) - toMinute(startTime) < 60) {
              actions.execute(async () => {
                throw new Error('A window must be at least 60 minutes long')
              })
              return
            }
            if (availabilityMode === 'weekly' && selectedDays.length === 0) {
              actions.execute(async () => {
                throw new Error('Pick at least one day of the week')
              })
              return
            }
            if (availabilityMode !== 'weekly' && !startDate) {
              actions.execute(async () => {
                throw new Error('Pick a date')
              })
              return
            }
            if (availabilityMode === 'range' && (!endDate || endDate < startDate)) {
              actions.execute(async () => {
                throw new Error('The last date must be on or after the first date')
              })
              return
            }
            const result = await actions.execute(
              () => addAvailability({
                dayOfWeeks: availabilityMode === 'date' ? [] : selectedDays,
                startMinute: toMinute(startTime),
                endMinute: toMinute(endTime),
                timeZone: activeTimeZone,
                startDate: availabilityMode === 'weekly' ? undefined : startDate,
                endDate: availabilityMode === 'range' ? endDate : availabilityMode === 'date' ? startDate : undefined,
              }).unwrap(),
              'Availability added',
            )
            if (result) {
              setStartDate('')
              setEndDate('')
            }
          }}
        >
          <div className="portal-availability-section">
            <span className="portal-availability-label">Repeat</span>
            <div className="portal-chip-row" aria-label="Availability repeat mode">
              {([
                ['weekly', 'Every week'],
                ['date', 'One date'],
                ['range', 'Date range'],
              ] as const).map(([mode, label]) => (
                <button
                  type="button"
                  key={mode}
                  className={availabilityMode === mode ? 'portal-chip portal-chip--active' : 'portal-chip'}
                  onClick={() => setAvailabilityMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {availabilityMode !== 'date' && (
            <div className="portal-availability-section">
              <span className="portal-availability-label">Days of the week {availabilityMode === 'range' ? '(none selected means every day)' : ''}</span>
              <div className="portal-chip-row">
                {dayNames.map((day, index) => (
                  <button
                    type="button"
                    key={day}
                    className={selectedDays.includes(index) ? 'portal-chip portal-chip--active' : 'portal-chip'}
                    onClick={() => setSelectedDays((current) => current.includes(index)
                      ? current.filter((value) => value !== index)
                      : [...current, index])}
                  >
                    {day.slice(0, 3)}
                  </button>
                ))}
              </div>
              <div className="portal-chip-row portal-chip-row--small">
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([1, 2, 3, 4, 5])}>Weekdays</button>
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([0, 6])}>Weekends</button>
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([0, 1, 2, 3, 4, 5, 6])}>Every day</button>
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([])}>Clear</button>
              </div>
            </div>
          )}
          {availabilityMode !== 'weekly' && (
            <div className="portal-availability-dates">
              <label>{availabilityMode === 'range' ? 'First date' : 'Date'}
                <input type="date" value={startDate} min={todayIso} onChange={(event) => setStartDate(event.target.value)} required />
              </label>
              {availabilityMode === 'range' && (
                <label>Last date
                  <input type="date" value={endDate} min={startDate || todayIso} onChange={(event) => setEndDate(event.target.value)} required />
                </label>
              )}
            </div>
          )}
          <div className="portal-availability-section">
            <div className="portal-availability-dates">
              <label>From<input type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} required /></label>
              <label>To<input type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} required /></label>
            </div>
            <span className="portal-availability-label">Length from start</span>
            <div className="portal-chip-row portal-chip-row--small">
              {[1, 2, 3, 4, 6].map((hours) => (
                <button type="button" className="portal-chip portal-chip--secondary" key={hours} onClick={() => setWindowLength(hours)}>{hours} hour{hours > 1 ? 's' : ''}</button>
              ))}
            </div>
            <span className="portal-availability-label">Part of day</span>
            <div className="portal-chip-row portal-chip-row--small">
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('09:00', '12:00')}>Morning 09:00–12:00</button>
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('12:00', '17:00')}>Afternoon 12:00–17:00</button>
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('17:00', '21:00')}>Evening 17:00–21:00</button>
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('08:00', '22:00')}>All day 08:00–22:00</button>
            </div>
          </div>
          <button type="submit" disabled={actions.busy || !activeMeetingUrl}>Add availability</button>
        </form>
        <ActionFeedback error={actions.error} notice={actions.notice} />
        <QueryFeedback loading={availability.isLoading} error={availability.error} />
        <div className="portal-list">
          {asArray(availability.data).map((slot) => {
            const startMinute = Number(slot.startMinute)
            const endMinute = Number(slot.endMinute)
            const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][Number(slot.dayOfWeek)] ?? 'Day'
            const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
            const startDateText = typeof slot.startDate === 'string' ? new Date(slot.startDate).toLocaleDateString() : ''
            const endDateText = typeof slot.endDate === 'string' ? new Date(slot.endDate).toLocaleDateString() : ''
            const dateLabel = startDateText
              ? startDateText === endDateText
                ? ` · ${startDateText}`
                : ` · ${startDateText} – ${endDateText}`
              : ''
            return (
              <article className="portal-list-item" key={idOf(slot)}>
                <div><strong>{day}{dateLabel} · {time(startMinute)}–{time(endMinute)}</strong><span>{valueText(slot.timeZone)}</span></div>
                <button type="button" className="portal-button-secondary" disabled={actions.busy} onClick={() => void actions.execute(
                  () => removeAvailability(idOf(slot)).unwrap(),
                  'Availability removed',
                )}>Remove</button>
              </article>
            )
          })}
        </div>
      </Panel>
    </div>
  )
}

function TeacherPayments({ accessToken }: { accessToken: string | null }) {
  const currency = useTeacherCurrency(accessToken)
  const actions = usePortalActions()
  const query = useGetTeacherPaymentsQuery(undefined, { skip: !accessToken })
  const [updatePayment] = useUpdatePaymentMutation()
  const data = asObject(query.data)
  const totals = asObject(data.totals)
  const history = asArray(data.history)
  return (
    <div className="portal-stack">
      <QueryFeedback loading={false} error={query.error} />
      {query.isLoading && (
        <>
          <StatsSkeleton count={3} />
          <Panel title="Per-class payments"><ListSkeleton rows={3} /></Panel>
        </>
      )}
      {query.data !== undefined && query.data !== null && (
        <>
          <section className="reference-stats">
            <article className="reference-stat"><span>Earned</span><strong>{displayMoney(totals.earnedCents, currency)}</strong></article>
            <article className="reference-stat"><span>Received</span><strong>{displayMoney(totals.receivedCents, currency)}</strong></article>
            <article className="reference-stat"><span>Unpaid classes</span><strong>{valueText(totals.unpaidCount, '0')}</strong></article>
          </section>
          <Panel title="Per-class payments">
            {history.length === 0 ? <EmptyState>Payments are created when a class is marked complete.</EmptyState> : (
              <div className="portal-list">
                {history.map((payment) => {
                  const child = asObject(payment.childId)
                  const course = asObject(payment.courseId)
                  return (
                    <article className="portal-list-item" key={idOf(payment)}>
                      <div>
                        <strong>{valueText(child.firstName)} {valueText(child.lastName, '')} · {valueText(course.title)}</strong>
                        <span>{displayDate(payment.createdAt)} · {valueText(payment.status)}</span>
                      </div>
                      <div className="portal-actions-row">
                        <strong>{displayMoney(payment.amountCents, currency)}</strong>
                        {payment.status === 'TO_RECEIVE' && (
                          <button type="button" disabled={actions.busy} onClick={() => void actions.execute(
                            () => updatePayment({ paymentId: idOf(payment), body: { status: 'RECEIVED' } }).unwrap(),
                            'Payment marked received',
                          )}>Mark received</button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </Panel>
          <ActionFeedback error={actions.error} notice={actions.notice} />
        </>
      )}
    </div>
  )
}

function TeacherReview({ accessToken }: { accessToken: string | null }) {
  const actions = usePortalActions()
  const query = useGetReviewWorkQuery(undefined, { skip: !accessToken })
  const [evaluateSubmission] = useEvaluateSubmissionMutation()
  return (
    <Panel title="Review work" description="Score submitted assignments and send feedback to the parent.">
      <QueryFeedback loading={query.isLoading} error={query.error} />
      {query.data !== undefined && asArray(query.data).length === 0 && <EmptyState>No submissions are waiting for review.</EmptyState>}
      <div className="portal-list">
        {asArray(query.data).map((item) => {
          const child = asObject(item.childId)
          const assignment = asObject(item.assignmentId)
          return (
            <article className="portal-list-item portal-list-item-column" key={idOf(item)}>
              <div><strong>{valueText(assignment.title)} · {valueText(child.firstName)} {valueText(child.lastName, '')}</strong><span>{displayDate(item.submittedAt)}</span></div>
              <blockquote>{valueText(item.answer)}</blockquote>
              <form
                className="portal-inline-form"
                onSubmit={async (event) => {
                  event.preventDefault()
                  const form = event.currentTarget
                  const values = new FormData(form)
                  const result = await actions.execute(
                    () => evaluateSubmission({
                      submissionId: idOf(item),
                      body: {
                        score: Number(values.get('score')),
                        feedback: values.get('feedback'),
                      },
                    }).unwrap(),
                    'Submission evaluated',
                  )
                  if (result) form.reset()
                }}
              >
                <label>Score<input name="score" type="number" min="0" max={valueText(assignment.maxScore, '100')} required /></label>
                <label>Feedback<textarea name="feedback" rows={2} maxLength={8000} required /></label>
                <button type="submit" disabled={actions.busy}>Save review</button>
              </form>
            </article>
          )
        })}
      </div>
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </Panel>
  )
}
