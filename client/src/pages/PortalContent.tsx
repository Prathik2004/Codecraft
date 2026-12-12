import type { AuthUser } from '../auth/auth-context'
import { ParentPortalContent } from './ParentPortalContent'
import { TeacherPortalContent } from './TeacherPortalContent'

export function PortalContent({
  role,
  section,
  accessToken,
  childId,
  user,
  gmailResult,
}: {
  role: 'TEACHER' | 'PARENT'
  section: string
  accessToken: string | null
  childId: string
  user: AuthUser
  gmailResult?: string | null
}) {
  return role === 'TEACHER'
    ? <TeacherPortalContent section={section} accessToken={accessToken} user={user} gmailResult={gmailResult} />
    : <ParentPortalContent section={section} accessToken={accessToken} childId={childId} />
}
