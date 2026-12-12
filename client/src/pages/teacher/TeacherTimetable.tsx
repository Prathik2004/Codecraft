import { useState } from 'react'
import { useGetTeacherClassesQuery } from '../../store/api'
import { Panel, QueryFeedback } from '../PortalShared'
import { SessionDialog } from '../SessionDialog'
import { WeeklyClassGrid } from '../WeeklyClassGrid'
import { asArray, getCalendarWeek, idOf } from '../portal-utils'

export function TeacherTimetable({ accessToken }: { accessToken: string | null }) {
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
