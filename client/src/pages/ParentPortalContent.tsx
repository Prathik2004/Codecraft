import { useState } from 'react'
import {
  useAttemptQuizMutation,
  useBookParentClassMutation,
  useGetParentBookingSlotsQuery,
  useGetParentClassesQuery,
  useGetParentCoursesQuery,
  useGetParentCurriculumQuery,
  useGetParentDashboardQuery,
  useGetParentHomeworkQuery,
  useGetParentInvoicesQuery,
  useGetParentMaterialsQuery,
  useGetParentProgressQuery,
  useGetParentQuizzesQuery,
  useSubmitAssignmentMutation,
} from '../store/api'
import { CourseClassDetail } from './CourseClassDetail'
import { ActionFeedback, EmptyState, Panel, QueryFeedback } from './PortalShared'
import { SessionDialog } from './SessionDialog'
import { WeeklyClassGrid } from './WeeklyClassGrid'
import { ListSkeleton, StatsSkeleton } from '../components/Skeleton'
import {
  asArray,
  asObject,
  displayDate,
  displayMoney,
  getCalendarWeek,
  idOf,
  usePortalActions,
  valueText,
  safeHref,
} from './portal-utils'

interface Props {
  section: string
  accessToken: string | null
  childId: string
}

export function ParentPortalContent(props: Props) {
  if (!props.childId && props.section !== 'home') {
    return <EmptyState>Add or link a learner to view this section.</EmptyState>
  }
  switch (props.section) {
    case 'home':
      return <ParentHome {...props} />
    case 'classes':
      return <ParentClasses {...props} />
    case 'courses':
      return <ParentCourses {...props} />
    case 'book':
      return <ParentBooking {...props} />
    case 'homework':
      return <ParentHomework {...props} />
    case 'quizzes':
      return <ParentQuizzes {...props} />
    case 'materials':
      return <ParentMaterials {...props} />
    case 'progress':
      return <ParentProgress {...props} />
    case 'payments':
      return <ParentPayments {...props} />
    default:
      return <EmptyState>Choose a workspace section from the navigation.</EmptyState>
  }
}

function ParentHome({ accessToken, childId }: Props) {
  const query = useGetParentDashboardQuery(childId, { skip: !accessToken })
  const data = asObject(query.data)
  const stats = asObject(data.stats)
  // One figure per currency, e.g. "₹1,500.00 · $40.00"; a plain zero when nothing is owed.
  const outstandingText = asArray(stats.outstanding)
    .map((entry) => displayMoney(entry.amountCents, valueText(entry.currency, 'USD')))
    .join(' · ') || displayMoney(0, 'USD')
  const nextClass = asObject(data.nextClass)
  const course = asObject(nextClass.courseId)
  const teacher = asObject(nextClass.teacherId)
  return (
    <div className="portal-stack">
      <QueryFeedback loading={false} error={query.error} />
      {query.isLoading && <StatsSkeleton />}
      {query.data !== undefined && query.data !== null && (
        <>
          <section className="reference-stats" aria-label="Learner overview">
            <article className="reference-stat"><span>Attendance</span><strong>{valueText(stats.attendancePercent, '0')}%</strong></article>
            <article className="reference-stat"><span>Pending homework</span><strong>{valueText(stats.pendingHomework, '0')}</strong></article>
            <article className="reference-stat"><span>Quizzes to take</span><strong>{valueText(stats.quizzesToTake, '0')}</strong></article>
            <article className="reference-stat"><span>Outstanding</span><strong>{outstandingText}</strong></article>
          </section>
          <Panel title="Next class">
            {data.nextClass !== null && data.nextClass !== undefined ? (
              <div className="portal-list-item">
                <div>
                  <strong>{valueText(course.title, valueText(nextClass.title, 'Class'))}</strong>
                  <span>Teacher {valueText(teacher.name)} · {valueText(nextClass.status)}</span>
                </div>
                <time>{displayDate(nextClass.scheduledAt)}</time>
              </div>
            ) : <EmptyState>No upcoming class is scheduled.</EmptyState>}
          </Panel>
          <div className="portal-dashboard-columns">
            <Panel title="To do">
              {asArray(data.todos).length === 0 ? <EmptyState>You’re all caught up.</EmptyState> : (
                <div className="portal-list">
                  {asArray(data.todos).map((todo, index) => (
                    <article className="portal-list-item" key={idOf(todo) || index}>
                      <strong>{valueText(todo.title, valueText(todo.type))}</strong>
                      <span>{valueText(todo.description, valueText(todo.dueAt))}</span>
                    </article>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Announcements">
              {asArray(data.announcements).length === 0 ? <EmptyState>No announcements yet.</EmptyState> : (
                <div className="portal-list">
                  {asArray(data.announcements).map((announcement) => (
                    <article className="portal-list-item" key={idOf(announcement)}>
                      <div><strong>{valueText(announcement.title)}</strong><span>{valueText(announcement.message)}</span></div>
                      <time>{displayDate(announcement.createdAt)}</time>
                    </article>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  )
}

function ParentClasses(props: Props) {
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null)
  const [weekOffset, setWeekOffset] = useState(0)
  const week = getCalendarWeek(weekOffset)
  const query = useGetParentClassesQuery(
    { childId: props.childId, from: week.from, to: week.to },
    { skip: !props.accessToken || !props.childId },
  )
  const selectedSession = asArray(query.data).find(
    (session) => idOf(session) === selectedClassId,
  ) ?? null
  return (
    <Panel title="Classes" description="Select a class to view its details, meeting link, or make changes.">
      <QueryFeedback loading={query.isLoading} error={query.error} shape="calendar" />
      {query.data !== undefined && (
        <WeeklyClassGrid
          role="PARENT"
          sessions={asArray(query.data)}
          weekOffset={weekOffset}
          onWeekChange={setWeekOffset}
          onSelect={(session) => setSelectedClassId(idOf(session))}
        />
      )}
      {selectedSession && (
        <SessionDialog
          role="PARENT"
          session={selectedSession}
          onClose={() => setSelectedClassId(null)}
        />
      )}
    </Panel>
  )
}

function ParentCourses(props: Props) {
  const courses = useGetParentCoursesQuery(props.childId, {
    skip: !props.accessToken || !props.childId,
  })
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const [selectedLessonId, setSelectedLessonId] = useState('')
  const courseId = selectedCourseId
  const curriculum = useGetParentCurriculumQuery(
    { childId: props.childId, courseId },
    { skip: !props.accessToken || !courseId },
  )
  const curriculumData = asObject(curriculum.data)
  const modules = asArray(curriculumData.modules)
  const classEntries = modules.flatMap((module) =>
    asArray(module.lessons).map((lesson) => ({ module, lesson })),
  )
  const selectedLessonIndex = classEntries.findIndex(
    ({ lesson }) => idOf(lesson) === selectedLessonId,
  )
  const selectedLesson = classEntries[selectedLessonIndex]?.lesson
  return (
    <Panel title="My courses" description="Choose a course to browse its classes and learning materials.">
        <QueryFeedback loading={courses.isLoading} error={courses.error} shape="accordion" />
        {courses.data && asArray(courses.data).length === 0 && <EmptyState>No courses are linked to this learner yet.</EmptyState>}
        <div className="portal-course-accordion-list">
          {asArray(courses.data).map((enrollment) => {
            const course = asObject(enrollment.course)
            const currentCourseId = idOf(course)
            const isOpen = courseId === currentCourseId
            return (
              <article className={`portal-course-accordion ${isOpen ? 'is-open' : ''}`} key={currentCourseId}>
                <button
                  type="button"
                  className="portal-course-trigger"
                  aria-expanded={isOpen}
                  aria-controls={`parent-course-${currentCourseId}`}
                  onClick={() => {
                    setSelectedCourseId(isOpen ? '' : currentCourseId)
                    setSelectedLessonId('')
                  }}
                >
                  <span className="portal-course-trigger-copy">
                    <strong>{valueText(course.title)}</strong>
                    <span>{valueText(course.classCount, '—')} classes · {displayMoney(enrollment.feePerClassCents, valueText(asObject(course.teacher).currency, 'USD'))} per class</span>
                  </span>
                  <span className="portal-course-chevron" aria-hidden="true">{isOpen ? '−' : '+'}</span>
                </button>
                {isOpen && (
                  <div className="portal-course-content" id={`parent-course-${currentCourseId}`}>
                    {selectedLesson ? (
                      <CourseClassDetail
                        key={idOf(selectedLesson)}
                        courseTitle={valueText(asObject(curriculumData.course).title, valueText(course.title))}
                        lesson={selectedLesson}
                        classNumber={selectedLessonIndex + 1}
                        onBack={() => setSelectedLessonId('')}
                      />
                    ) : (
                      <>
                        <p className="portal-course-description">{valueText(course.description, 'Course curriculum')}</p>
                        <QueryFeedback loading={curriculum.isLoading} error={curriculum.error} />
                        {curriculum.data !== undefined && classEntries.length === 0 && <EmptyState>Course lessons are being prepared.</EmptyState>}
                        {classEntries.length > 0 && (
                          <div className="portal-parent-class-grid">
                            {classEntries.map(({ module, lesson }, index) => {
                              const resources = asArray(lesson.resources)
                              return (
                                <button
                                  type="button"
                                  className="portal-parent-class-card"
                                  key={idOf(lesson)}
                                  onClick={() => setSelectedLessonId(idOf(lesson))}
                                >
                                  <span className="portal-parent-class-number">CLASS {String(index + 1).padStart(2, '0')}</span>
                                  <strong>{valueText(lesson.title, `Class ${index + 1}`)}</strong>
                                  <span className="portal-parent-class-module">{valueText(module.title)}</span>
                                  <span className="portal-parent-class-badges">
                                    {typeof lesson.homeworkInstruction === 'string' && lesson.homeworkInstruction && <span>Homework</span>}
                                    {resources.some((resource) => ['PDF', 'PPT', 'DOCUMENT'].includes(valueText(resource.type).toUpperCase())) && <span>Slides</span>}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
    </Panel>
  )
}

function ParentBooking(props: Props) {
  const actions = usePortalActions()
  const courses = useGetParentCoursesQuery(props.childId, {
    skip: !props.accessToken || !props.childId,
  })
  const [bookClass] = useBookParentClassMutation()
  const [courseId, setCourseId] = useState('')
  const [selectedStartAt, setSelectedStartAt] = useState('')
  const course = asArray(courses.data).find(
    (item) => idOf(asObject(item).course) === courseId,
  )
  const slots = useGetParentBookingSlotsQuery(
    { childId: props.childId, courseId },
    { skip: !props.accessToken || !props.childId || !courseId },
  )
  const slotData = asObject(slots.data)
  const availableSlots = asArray(slotData.slots)
  return (
    <Panel title="Book a class" description="Choose one of the teacher’s available times for an enrolled course.">
      <label className="portal-field">Course
        <select value={courseId} onChange={(event) => {
          setCourseId(event.target.value)
          setSelectedStartAt('')
        }}>
          <option value="">Select course</option>
          {asArray(courses.data).map((item) => {
            const entry = asObject(item)
            const itemCourse = asObject(entry.course)
            return <option key={idOf(itemCourse)} value={idOf(itemCourse)}>{valueText(itemCourse.title)}</option>
          })}
        </select>
      </label>
      <QueryFeedback loading={courses.isLoading || slots.isLoading} error={courses.error ?? slots.error} />
      {course !== undefined && <p className="portal-muted">Fee per class: {displayMoney(asObject(course).feePerClassCents, valueText(asObject(asObject(asObject(course).course).teacher).currency, 'USD'))}</p>}
      {courseId && availableSlots.length === 0 && slots.data !== undefined && <EmptyState>No booking times are currently available.</EmptyState>}
      <form
        className="portal-inline-form"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!selectedStartAt) return
          const result = await actions.execute(
            () => bookClass({
              childId: props.childId,
              courseId,
              scheduledAt: selectedStartAt,
            }).unwrap(),
            'Class booked',
          )
          if (result) setSelectedStartAt('')
        }}
      >
        <label>Available times
          <select value={selectedStartAt} onChange={(event) => setSelectedStartAt(event.target.value)} required>
            <option value="">Select a time</option>
            {availableSlots.map((slot) => (
              <option value={valueText(slot.startAt, '')} key={valueText(slot.startAt, '')}>
                {displayDate(slot.startAt)} (your time) · {displayDate(slot.startAt, valueText(slot.timeZone))} ({valueText(slot.timeZone)} teacher time)
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={actions.busy || !courseId || !selectedStartAt}>Book this class</button>
      </form>
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </Panel>
  )
}

function ParentHomework(props: Props) {
  const actions = usePortalActions()
  const [status, setStatus] = useState('ALL')
  const query = useGetParentHomeworkQuery(
    { childId: props.childId, status },
    { skip: !props.accessToken || !props.childId },
  )
  const [submitAssignment] = useSubmitAssignmentMutation()
  return (
    <Panel title="Homework" description="Submit work for the selected learner and review teacher feedback.">
      <label className="portal-field">Status<select value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="ALL">All</option><option value="PENDING">Assigned</option><option value="SUBMITTED">Submitted</option><option value="EVALUATED">Evaluated</option>
      </select></label>
      <QueryFeedback loading={query.isLoading} error={query.error} />
      {query.data !== undefined && asArray(query.data).length === 0 && <EmptyState>No homework in this view.</EmptyState>}
      <div className="portal-list">
        {asArray(query.data).map((item) => {
          const assignment = asObject(item.assignment)
          const submission = asObject(item.submission)
          const canSubmit = item.status === 'PENDING'
          return (
            <article className="portal-list-item portal-list-item-column" key={`${idOf(assignment)}-${props.childId}`}>
              <div className="portal-list-item">
                <div><strong>{valueText(assignment.title)}</strong><span>{valueText(asObject(assignment.courseId).title)} · {valueText(item.status)}</span></div>
                <span>Due {displayDate(assignment.dueAt)}</span>
              </div>
              <p>{valueText(assignment.instructions)}</p>
              {typeof submission.answer === 'string' && <blockquote>{submission.answer}</blockquote>}
              {item.status === 'EVALUATED' && (
                <p>Score: {valueText(submission.score)} / {valueText(assignment.maxScore)} · {valueText(submission.feedback, 'No feedback')}</p>
              )}
              {canSubmit && (
                <form
                  className="portal-inline-form"
                  onSubmit={async (event) => {
                    event.preventDefault()
                    const form = event.currentTarget
                    const values = new FormData(form)
                    const result = await actions.execute(
                      () => submitAssignment({
                        assignmentId: idOf(assignment),
                        body: {
                          childId: props.childId,
                          answer: values.get('answer'),
                        },
                      }).unwrap(),
                      'Homework submitted',
                    )
                    if (result) form.reset()
                  }}
                >
                  <label>Your answer<textarea name="answer" rows={3} required maxLength={20000} defaultValue={valueText(submission.answer, '')} /></label>
                  <button type="submit" disabled={actions.busy}>{item.status === 'SUBMITTED' ? 'Update submission' : 'Submit homework'}</button>
                </form>
              )}
            </article>
          )
        })}
      </div>
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </Panel>
  )
}

function ParentQuizzes(props: Props) {
  const actions = usePortalActions()
  const query = useGetParentQuizzesQuery(props.childId, {
    skip: !props.accessToken || !props.childId,
  })
  const [attemptQuiz] = useAttemptQuizMutation()
  return (
    <Panel title="Quizzes" description="Complete each quiz once and review your results.">
      <QueryFeedback loading={query.isLoading} error={query.error} />
      {query.data !== undefined && asArray(query.data).length === 0 && <EmptyState>No quizzes are available yet.</EmptyState>}
      <div className="portal-list">
        {asArray(query.data).map((item) => {
          const quiz = asObject(item.quiz)
          const questions = asArray(quiz.questions)
          const result = asObject(item.result)
          return (
            <article className="portal-list-item portal-list-item-column" key={idOf(quiz)}>
              <div><strong>{valueText(quiz.title)}</strong><span>{valueText(asObject(quiz.course).title)}</span></div>
              {item.result ? (
                <p>Result: {valueText(result.score)} / {valueText(result.maxScore)} · {displayDate(result.submittedAt)}</p>
              ) : (
                <form
                  className="portal-inline-form"
                  onSubmit={async (event) => {
                    event.preventDefault()
                    const form = event.currentTarget
                    const values = new FormData(form)
                    const answers = questions.map((question) => ({
                      questionId: idOf(question),
                      selectedChoice: Number(values.get(idOf(question))),
                    }))
                    await actions.execute(
                      () => attemptQuiz({
                        quizId: idOf(quiz),
                        body: { childId: props.childId, answers },
                      }).unwrap(),
                      'Quiz submitted',
                    )
                  }}
                >
                  {questions.map((question, index) => (
                    <fieldset className="portal-question" key={idOf(question)}>
                      <legend>{index + 1}. {valueText(question.prompt)}</legend>
                      {Array.isArray(question.choices) && question.choices.map((choice, choiceIndex) => (
                        <label key={choiceIndex}>
                          <input type="radio" name={idOf(question)} value={choiceIndex} required />
                          {valueText(choice)}
                        </label>
                      ))}
                    </fieldset>
                  ))}
                  <button type="submit" disabled={actions.busy || questions.length === 0}>Submit quiz</button>
                </form>
              )}
            </article>
          )
        })}
      </div>
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </Panel>
  )
}

function ParentMaterials(props: Props) {
  const query = useGetParentMaterialsQuery(props.childId, {
    skip: !props.accessToken || !props.childId,
  })
  return (
    <Panel title="Materials" description="Open course resources shared by the teacher.">
      <QueryFeedback loading={query.isLoading} error={query.error} />
      {query.data !== undefined && asArray(query.data).length === 0 && <EmptyState>No materials have been shared yet.</EmptyState>}
      <div className="portal-list">
        {asArray(query.data).map((resource) => (
          <article className="portal-list-item" key={idOf(resource)}>
            <div>
              <strong>{valueText(resource.title)}</strong>
              <span>{valueText(asObject(resource.course).title)} · {valueText(asObject(resource.lesson).title)} · {valueText(resource.type)}</span>
            </div>
            <a className="portal-button-link" href={safeHref(resource.url)} target="_blank" rel="noreferrer">Open</a>
          </article>
        ))}
      </div>
    </Panel>
  )
}

function ParentProgress(props: Props) {
  const query = useGetParentProgressQuery(props.childId, {
    skip: !props.accessToken || !props.childId,
  })
  const data = asObject(query.data)
  const learner = asArray(data.children)[0]
  const courses = asArray(asObject(learner).courses)
  const attendance = asObject(data.attendance)
  return (
    <div className="portal-stack">
      <QueryFeedback loading={false} error={query.error} />
      {query.isLoading && (
        <>
          <StatsSkeleton />
          <Panel title="Course progress"><ListSkeleton rows={2} /></Panel>
        </>
      )}
      {query.data !== undefined && query.data !== null && (
        <>
          <section className="reference-stats">
            <article className="reference-stat"><span>Attendance rate</span><strong>{valueText(attendance.percent, '0')}%</strong></article>
            <article className="reference-stat"><span>Classes recorded</span><strong>{valueText(attendance.total, '0')}</strong></article>
            <article className="reference-stat"><span>Present</span><strong>{valueText(attendance.present, '0')}</strong></article>
            <article className="reference-stat"><span>Late / absent</span><strong>{valueText(attendance.late, '0')} / {valueText(attendance.absent, '0')}</strong></article>
          </section>
          <Panel title="Course progress">
            {courses.length === 0 ? <EmptyState>No course progress is available yet.</EmptyState> : (
              <div className="portal-list">
                {courses.map((course) => (
                  <article className="portal-list-item" key={idOf(course)}>
                    <div><strong>{valueText(course.course)}</strong><span>{valueText(course.completedClasses)} of {valueText(course.totalClasses)} classes complete</span></div>
                    <strong>{valueText(course.percent, '0')}%</strong>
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

function ParentPayments(props: Props) {
  const query = useGetParentInvoicesQuery(props.childId, {
    skip: !props.accessToken || !props.childId,
  })
  return (
    <Panel title="Payments" description="Invoices and class charges for the selected learner. Online payment will be available in a later release.">
      <QueryFeedback loading={query.isLoading} error={query.error} />
      {query.data !== undefined && asArray(query.data).length === 0 && <EmptyState>No invoices yet.</EmptyState>}
      <div className="portal-list">
        {asArray(query.data).map((invoice) => (
          <article className="portal-list-item" key={idOf(invoice)}>
            <div><strong>{valueText(invoice.number)} · {valueText(invoice.description)}</strong><span>{valueText(asObject(invoice.courseId).title)} · {valueText(invoice.status)}</span></div>
            <div><strong>{displayMoney(invoice.amountCents, valueText(invoice.currency, 'USD'))}</strong><span>Due {displayDate(invoice.dueAt)}</span></div>
          </article>
        ))}
      </div>
    </Panel>
  )
}
