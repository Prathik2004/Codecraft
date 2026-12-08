import type { AuthUser } from '../auth/auth-context'
import { ParentPortalContent } from './ParentPortalContent'
import { TeacherPortalContent } from './TeacherPortalContent'

export function PortalContent({
  role,
  section,
  accessToken,
  childId,
  user,
}: {
  role: 'TEACHER' | 'PARENT'
  section: string
  accessToken: string | null
  childId: string
  user: AuthUser
}) {
  return role === 'TEACHER'
    ? <TeacherPortalContent section={section} accessToken={accessToken} user={user} />
    : <ParentPortalContent section={section} accessToken={accessToken} childId={childId} />
}
