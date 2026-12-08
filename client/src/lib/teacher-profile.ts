import { useQuery } from '@tanstack/react-query'
import { getJson } from './api-client'

export interface TeacherProfile {
  name: string
  email: string
  meetingUrl?: string
  timeZone: string
  currency: string
  onboardingCompleted: boolean
}

/** The signed-in teacher's profile. Shares its cache key with the portal's profile panels. */
export function useTeacherProfile(accessToken: string | null) {
  return useQuery({
    queryKey: ['portal-data', 'teacher', 'profile'],
    queryFn: () => getJson<TeacherProfile>('/teacher/profile', accessToken ?? undefined),
    enabled: !!accessToken,
  })
}

/** The currency every amount shown to this teacher uses. */
export function useTeacherCurrency(accessToken: string | null): string {
  return useTeacherProfile(accessToken).data?.currency ?? 'USD'
}
