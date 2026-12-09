import { useGetTeacherProfileQuery, type TeacherProfile } from '../store/api'

export type { TeacherProfile }

/** The signed-in teacher's profile. Shares its cache entry with the portal's profile panels. */
export function useTeacherProfile(accessToken: string | null) {
  return useGetTeacherProfileQuery(undefined, { skip: !accessToken })
}

/** The currency every amount shown to this teacher uses. */
export function useTeacherCurrency(accessToken: string | null): string {
  return useTeacherProfile(accessToken).data?.currency ?? 'USD'
}
