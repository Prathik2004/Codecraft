import type { AuthUser } from '../auth/auth-context'
import { EmptyState } from './PortalShared'
import { TeacherOverview } from './teacher/TeacherOverview'
import { TeacherStudents } from './teacher/TeacherStudents'
import { TeacherCourses } from './teacher/TeacherCourses'
import { TeacherTimetable } from './teacher/TeacherTimetable'
import { TeacherAvailability } from './teacher/TeacherAvailability'
import { TeacherPayments } from './teacher/TeacherPayments'
import { TeacherReview } from './teacher/TeacherReview'
import { TeacherSettings } from './teacher/TeacherSettings'

// Onboarding reuses these two sections.
export { TeacherAvailability, TeacherCourses }

interface Props {
  section: string
  accessToken: string | null
  user: AuthUser
  /** `?gmail=<result>` from the Google redirect, shown on the settings section. */
  gmailResult?: string | null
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
    case 'settings':
      return (
        <TeacherSettings
          accessToken={props.accessToken}
          email={props.user.email}
          gmailResult={props.gmailResult}
        />
      )
    default:
      return <EmptyState>Choose a workspace section from the navigation.</EmptyState>
  }
}
