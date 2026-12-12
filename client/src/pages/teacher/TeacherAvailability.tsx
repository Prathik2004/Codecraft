import { useState } from 'react'
import {
  useAddAvailabilityMutation,
  useGetTeacherAvailabilityQuery,
  useGetTeacherProfileQuery,
  useRemoveAvailabilityMutation,
  useUpdateTeacherProfileMutation,
} from '../../store/api'
import { ActionFeedback, Panel, QueryFeedback } from '../PortalShared'
import { CURRENCIES, timeZoneOptions } from '../../lib/currency'
import {
  asArray,
  asObject,
  idOf,
  usePortalActions,
  valueText,
} from '../portal-utils'

export function TeacherAvailability({ accessToken, hideProfile = false }: { accessToken: string | null; hideProfile?: boolean }) {
  const actions = usePortalActions()
  const profile = useGetTeacherProfileQuery(undefined, { skip: !accessToken })
  const availability = useGetTeacherAvailabilityQuery(undefined, { skip: !accessToken })
  const [updateProfile] = useUpdateTeacherProfileMutation()
  const [addAvailability] = useAddAvailabilityMutation()
  const [removeAvailability] = useRemoveAvailabilityMutation()
  const [meetingUrl, setMeetingUrl] = useState('')
  const [timeZone, setTimeZone] = useState('')
  const [currency, setCurrency] = useState('')
  const [availabilityMode, setAvailabilityMode] = useState<'weekly' | 'date' | 'range'>('weekly')
  const [selectedDays, setSelectedDays] = useState<number[]>([1])
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('10:00')
  const profileData = asObject(profile.data)
  const activeMeetingUrl = meetingUrl || valueText(profileData.meetingUrl, '')
  const activeTimeZone = timeZone || valueText(profileData.timeZone, 'UTC')
  const activeCurrency = currency || valueText(profileData.currency, 'USD')
  const todayIso = new Date().toISOString().slice(0, 10)
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const toMinute = (value: string) => {
    const [hours, minutes] = value.split(':').map(Number)
    return hours * 60 + minutes
  }
  const timeText = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
  const setWindowLength = (hours: number) => {
    const from = toMinute(startTime)
    const total = Math.min(from + hours * 60, 23 * 60 + 59)
    setEndTime(timeText(total))
  }
  const setTimePreset = (from: string, to: string) => {
    setStartTime(from)
    setEndTime(to)
  }

  return (
    <div className="portal-stack">
      {!hideProfile && <Panel title="Teacher profile" description="Set your meeting link, time zone and the currency used for every fee and payment.">
        <QueryFeedback loading={profile.isLoading} error={profile.error} shape="form" />
        {profile.data !== undefined && profile.data !== null && (
          <form
            className="portal-form-grid"
            onSubmit={async (event) => {
              event.preventDefault()
              const result = await actions.execute(
                () => updateProfile({
                  meetingUrl: activeMeetingUrl,
                  timeZone: activeTimeZone,
                  currency: activeCurrency,
                }).unwrap(),
                'Profile settings saved',
              )
              if (result) {
                setMeetingUrl('')
                setTimeZone('')
                setCurrency('')
              }
            }}
          >
            <label>Google Meet or Zoom link<input type="url" value={activeMeetingUrl} onChange={(event) => setMeetingUrl(event.target.value)} required /></label>
            <label>Time zone<select value={activeTimeZone} onChange={(event) => setTimeZone(event.target.value)}>{timeZoneOptions(activeTimeZone).map((zone) => <option key={zone} value={zone}>{zone.replace(/_/g, ' ')}</option>)}</select></label>
            <label>Currency for fees and payments<select value={activeCurrency} onChange={(event) => setCurrency(event.target.value)}>{CURRENCIES.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label>
            <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Save profile'}</button>
          </form>
        )}
      </Panel>}
      <Panel title="Availability" description="Create recurring or date-specific one-hour booking windows.">
        <form
          className="portal-availability-form"
          onSubmit={async (event) => {
            event.preventDefault()
            if (toMinute(endTime) - toMinute(startTime) < 60) {
              actions.execute(async () => {
                throw new Error('A window must be at least 60 minutes long')
              })
              return
            }
            if (availabilityMode === 'weekly' && selectedDays.length === 0) {
              actions.execute(async () => {
                throw new Error('Pick at least one day of the week')
              })
              return
            }
            if (availabilityMode !== 'weekly' && !startDate) {
              actions.execute(async () => {
                throw new Error('Pick a date')
              })
              return
            }
            if (availabilityMode === 'range' && (!endDate || endDate < startDate)) {
              actions.execute(async () => {
                throw new Error('The last date must be on or after the first date')
              })
              return
            }
            const result = await actions.execute(
              () => addAvailability({
                dayOfWeeks: availabilityMode === 'date' ? [] : selectedDays,
                startMinute: toMinute(startTime),
                endMinute: toMinute(endTime),
                timeZone: activeTimeZone,
                startDate: availabilityMode === 'weekly' ? undefined : startDate,
                endDate: availabilityMode === 'range' ? endDate : availabilityMode === 'date' ? startDate : undefined,
              }).unwrap(),
              'Availability added',
            )
            if (result) {
              setStartDate('')
              setEndDate('')
            }
          }}
        >
          <div className="portal-availability-section">
            <span className="portal-availability-label">Repeat</span>
            <div className="portal-chip-row" aria-label="Availability repeat mode">
              {([
                ['weekly', 'Every week'],
                ['date', 'One date'],
                ['range', 'Date range'],
              ] as const).map(([mode, label]) => (
                <button
                  type="button"
                  key={mode}
                  className={availabilityMode === mode ? 'portal-chip portal-chip--active' : 'portal-chip'}
                  onClick={() => setAvailabilityMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {availabilityMode !== 'date' && (
            <div className="portal-availability-section">
              <span className="portal-availability-label">Days of the week {availabilityMode === 'range' ? '(none selected means every day)' : ''}</span>
              <div className="portal-chip-row">
                {dayNames.map((day, index) => (
                  <button
                    type="button"
                    key={day}
                    className={selectedDays.includes(index) ? 'portal-chip portal-chip--active' : 'portal-chip'}
                    onClick={() => setSelectedDays((current) => current.includes(index)
                      ? current.filter((value) => value !== index)
                      : [...current, index])}
                  >
                    {day.slice(0, 3)}
                  </button>
                ))}
              </div>
              <div className="portal-chip-row portal-chip-row--small">
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([1, 2, 3, 4, 5])}>Weekdays</button>
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([0, 6])}>Weekends</button>
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([0, 1, 2, 3, 4, 5, 6])}>Every day</button>
                <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setSelectedDays([])}>Clear</button>
              </div>
            </div>
          )}
          {availabilityMode !== 'weekly' && (
            <div className="portal-availability-dates">
              <label>{availabilityMode === 'range' ? 'First date' : 'Date'}
                <input type="date" value={startDate} min={todayIso} onChange={(event) => setStartDate(event.target.value)} required />
              </label>
              {availabilityMode === 'range' && (
                <label>Last date
                  <input type="date" value={endDate} min={startDate || todayIso} onChange={(event) => setEndDate(event.target.value)} required />
                </label>
              )}
            </div>
          )}
          <div className="portal-availability-section">
            <div className="portal-availability-dates">
              <label>From<input type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} required /></label>
              <label>To<input type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} required /></label>
            </div>
            <span className="portal-availability-label">Length from start</span>
            <div className="portal-chip-row portal-chip-row--small">
              {[1, 2, 3, 4, 6].map((hours) => (
                <button type="button" className="portal-chip portal-chip--secondary" key={hours} onClick={() => setWindowLength(hours)}>{hours} hour{hours > 1 ? 's' : ''}</button>
              ))}
            </div>
            <span className="portal-availability-label">Part of day</span>
            <div className="portal-chip-row portal-chip-row--small">
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('09:00', '12:00')}>Morning 09:00–12:00</button>
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('12:00', '17:00')}>Afternoon 12:00–17:00</button>
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('17:00', '21:00')}>Evening 17:00–21:00</button>
              <button type="button" className="portal-chip portal-chip--secondary" onClick={() => setTimePreset('08:00', '22:00')}>All day 08:00–22:00</button>
            </div>
          </div>
          <button type="submit" disabled={actions.busy || !activeMeetingUrl}>Add availability</button>
        </form>
        <ActionFeedback error={actions.error} notice={actions.notice} />
        <QueryFeedback loading={availability.isLoading} error={availability.error} />
        <div className="portal-list">
          {asArray(availability.data).map((slot) => {
            const startMinute = Number(slot.startMinute)
            const endMinute = Number(slot.endMinute)
            const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][Number(slot.dayOfWeek)] ?? 'Day'
            const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
            const startDateText = typeof slot.startDate === 'string' ? new Date(slot.startDate).toLocaleDateString() : ''
            const endDateText = typeof slot.endDate === 'string' ? new Date(slot.endDate).toLocaleDateString() : ''
            const dateLabel = startDateText
              ? startDateText === endDateText
                ? ` · ${startDateText}`
                : ` · ${startDateText} – ${endDateText}`
              : ''
            return (
              <article className="portal-list-item" key={idOf(slot)}>
                <div><strong>{day}{dateLabel} · {time(startMinute)}–{time(endMinute)}</strong><span>{valueText(slot.timeZone)}</span></div>
                <button type="button" className="portal-button-secondary" disabled={actions.busy} onClick={() => void actions.execute(
                  () => removeAvailability(idOf(slot)).unwrap(),
                  'Availability removed',
                )}>Remove</button>
              </article>
            )
          })}
        </div>
      </Panel>
    </div>
  )
}
