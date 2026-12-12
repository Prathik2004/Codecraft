import { LearningSceneLoader } from '../../components/LearningSceneLoader'
import { useGetTeacherDashboardQuery } from '../../store/api'
import { EmptyState, Panel, QueryFeedback } from '../PortalShared'
import { ListSkeleton, StatsSkeleton } from '../../components/Skeleton'
import { useTeacherCurrency } from '../../lib/teacher-profile'
import {
  asArray,
  asObject,
  displayDate,
  displayMoney,
  idOf,
  valueText,
} from '../portal-utils'

export function TeacherOverview({ accessToken }: { accessToken: string | null }) {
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
