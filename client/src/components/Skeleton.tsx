import { GraduationCap } from 'lucide-react'

/** A shimmering placeholder block. Decorative: the wrapper announces the loading state. */
export function Skeleton({ width, height = 14, radius = 8, className = '' }: { width?: number | string; height?: number | string; radius?: number; className?: string }) {
  return <span className={`sk ${className}`} style={{ width, height, borderRadius: radius }} aria-hidden="true" />
}

/** Placeholder for the cards that sit in a stats row. */
export function StatsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="reference-stats sk-delay" role="status" aria-busy="true" aria-label="Loading figures">
      {Array.from({ length: count }).map((_, index) => (
        <article className="reference-stat" key={index} aria-hidden="true">
          <Skeleton width="55%" height={13} />
          <Skeleton width="40%" height={28} radius={10} />
        </article>
      ))}
    </div>
  )
}

/** Placeholder for a list of records. */
export function ListSkeleton({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="portal-list sk-delay" role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }).map((_, index) => (
        <div className="portal-list-item" key={index} aria-hidden="true">
          <div style={{ flex: 1 }}>
            <Skeleton width={`${62 - index * 8}%`} height={15} />
            <Skeleton width={`${40 - index * 4}%`} height={12} />
          </div>
          <Skeleton width={64} height={28} radius={10} />
        </div>
      ))}
    </div>
  )
}

/** Whole-page placeholder shown while the session or a route chunk loads. */
export function PageSkeleton({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="reference-portal sk-page" role="status" aria-busy="true" aria-label={label}>
      <header className="reference-portal-header" aria-hidden="true">
        <span className="reference-brand">
          <span className="reference-brand-mark"><GraduationCap size={18} /></span>
          <span>Codecraft Learning</span>
        </span>
        <Skeleton width={150} height={36} radius={10} />
      </header>
      <main className="reference-portal-main" aria-hidden="true">
        <div className="reference-portal-content">
          <Skeleton width="min(320px, 70%)" height={38} radius={10} />
          <section className="reference-progress-scene sk-panel-fill"><Skeleton width="100%" height="100%" radius={16} /></section>
          <div className="reference-stats">
            {[0, 1, 2].map((item) => (
              <article className="reference-stat" key={item}>
                <Skeleton width="55%" height={13} />
                <Skeleton width="40%" height={28} radius={10} />
              </article>
            ))}
          </div>
        </div>
      </main>
    </div>
  )
}

/** Placeholder for accordion-style lists (courses). */
export function AccordionSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="portal-course-accordion-list sk-delay" role="status" aria-busy="true" aria-label="Loading courses">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="portal-course-accordion" key={index} aria-hidden="true">
          <div className="portal-course-trigger" style={{ cursor: 'default' }}>
            <div className="portal-course-trigger-copy" style={{ flex: 1 }}>
              <Skeleton width={`${50 - index * 6}%`} height={16} />
              <Skeleton width={`${70 - index * 8}%`} height={12} />
            </div>
            <Skeleton width={22} height={22} radius={11} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Placeholder for the weekly timetable: header, week buttons and a day grid. */
export function CalendarSkeleton() {
  return (
    <div className="portal-week-calendar sk-delay" role="status" aria-busy="true" aria-label="Loading timetable">
      <div className="portal-week-calendar-header" aria-hidden="true">
        <div>
          <Skeleton width={190} height={20} />
          <Skeleton width={150} height={12} />
        </div>
        <div className="portal-week-calendar-nav">
          <Skeleton width={64} height={34} radius={10} />
          <Skeleton width={86} height={34} radius={10} />
          <Skeleton width={64} height={34} radius={10} />
        </div>
      </div>
      <div className="portal-week-calendar-scroll" aria-hidden="true">
        <div className="sk-calendar-grid">
          {Array.from({ length: 6 * 5 }).map((_, index) => (
            <Skeleton key={index} height={index < 5 ? 34 : 56} radius={8} />
          ))}
        </div>
      </div>
    </div>
  )
}

/** Placeholder for a settings-style form. */
export function FormSkeleton({ fields = 4 }: { fields?: number }) {
  return (
    <div className="portal-form-grid sk-delay" role="status" aria-busy="true" aria-label="Loading form">
      {Array.from({ length: fields }).map((_, index) => (
        <div key={index} className="portal-field" aria-hidden="true">
          <Skeleton width={90} height={12} />
          <Skeleton height={40} radius={10} />
        </div>
      ))}
    </div>
  )
}
