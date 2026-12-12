import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AuthUser } from '../auth/auth-context'

// Stub each section so this test covers only the section routing.
vi.mock('./teacher/TeacherOverview', () => ({ TeacherOverview: () => <p>overview section</p> }))
vi.mock('./teacher/TeacherStudents', () => ({ TeacherStudents: () => <p>students section</p> }))
vi.mock('./teacher/TeacherCourses', () => ({ TeacherCourses: () => <p>courses section</p> }))
vi.mock('./teacher/TeacherTimetable', () => ({ TeacherTimetable: () => <p>timetable section</p> }))
vi.mock('./teacher/TeacherAvailability', () => ({ TeacherAvailability: () => <p>availability section</p> }))
vi.mock('./teacher/TeacherPayments', () => ({ TeacherPayments: () => <p>payments section</p> }))
vi.mock('./teacher/TeacherReview', () => ({ TeacherReview: () => <p>review section</p> }))
vi.mock('./teacher/TeacherSettings', () => ({ TeacherSettings: () => <p>settings section</p> }))

const { TeacherPortalContent } = await import('./TeacherPortalContent')
const user = {} as AuthUser

describe('TeacherPortalContent', () => {
  it.each(['overview', 'students', 'courses', 'timetable', 'availability', 'payments', 'review', 'settings'])(
    'shows the %s section',
    (section) => {
      render(<TeacherPortalContent section={section} accessToken="token" user={user} />)
      expect(screen.getByText(`${section} section`)).toBeInTheDocument()
    },
  )

  it('asks the teacher to pick a section when the section is unknown', () => {
    render(<TeacherPortalContent section="nowhere" accessToken="token" user={user} />)
    expect(screen.getByText('Choose a workspace section from the navigation.')).toBeInTheDocument()
  })
})
