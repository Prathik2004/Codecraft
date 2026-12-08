import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, GraduationCap, LogOut } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/use-auth'
import { getJson, patchJson, postJson } from '../lib/api-client'
import { CURRENCIES, browserTimeZone, guessCurrency, timeZoneOptions } from '../lib/currency'
import type { TeacherProfile } from '../lib/teacher-profile'
import { ActionFeedback } from './PortalShared'
import { usePortalActions } from './portal-utils'
import { TeacherAvailability, TeacherCourses } from './TeacherPortalContent'

const STEPS = [
  { title: 'Region & currency', hint: 'Time zone and the currency you charge in' },
  { title: 'Availability', hint: 'When students can book you' },
  { title: 'Courses', hint: 'What you teach' },
] as const

export function OnboardingPage({ profile, accessToken }: { profile: TeacherProfile; accessToken: string }) {
  const [step, setStep] = useState(0)
  const { logout } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actions = usePortalActions()

  const slots = useQuery({
    queryKey: ['portal-data', 'teacher', 'availability'],
    queryFn: () => getJson<unknown[]>('/teacher/availability', accessToken),
  })
  const courses = useQuery({
    queryKey: ['portal-data', 'teacher', 'courses'],
    queryFn: () => getJson<unknown[]>('/teacher/courses', accessToken),
  })

  const finish = async () => {
    const result = await actions.execute(
      () => postJson('/teacher/onboarding/complete', {}, accessToken),
      'Your workspace is ready',
    )
    if (result) {
      await queryClient.invalidateQueries({ queryKey: ['portal-data', 'teacher', 'profile'] })
      navigate('/teacher', { replace: true })
    }
  }

  const signOut = async () => {
    await logout()
    navigate('/', { replace: true })
  }

  return (
    <div className="reference-portal">
      <header className="reference-portal-header">
        <Link className="reference-brand" to="/" aria-label="Codecraft Learning home">
          <span className="reference-brand-mark" aria-hidden="true"><GraduationCap size={18} /></span>
          <span>Codecraft Learning</span>
        </Link>
        <div className="reference-account">
          <div className="reference-account-copy"><strong>{profile.name}</strong><span>Setting up</span></div>
          <button type="button" className="reference-signout" onClick={signOut}><LogOut size={15} /> Sign out</button>
        </div>
      </header>

      <main className="reference-portal-main">
        <div className="reference-portal-content">
          <h1>Let’s set up your workspace</h1>
          <p className="portal-muted onboarding-lede">A few quick details so your schedule, fees and courses are right from day one. You can change any of this later.</p>

          <ol className="onboarding-steps" aria-label="Setup progress">
            {STEPS.map((item, index) => (
              <li key={item.title} className={index === step ? 'is-current' : index < step ? 'is-done' : ''} aria-current={index === step ? 'step' : undefined}>
                <span className="onboarding-dot">{index < step ? <Check size={14} /> : index + 1}</span>
                <span className="onboarding-step-copy"><strong>{item.title}</strong><small>{item.hint}</small></span>
              </li>
            ))}
          </ol>

          {step === 0 && <RegionStep profile={profile} accessToken={accessToken} onDone={() => setStep(1)} />}

          {step === 1 && (
            <div className="portal-stack">
              <TeacherAvailability accessToken={accessToken} hideProfile />
              <div className="onboarding-nav">
                <button type="button" className="portal-button-secondary onboarding-secondary" onClick={() => setStep(0)}>Back</button>
                <span className="portal-muted">{(slots.data?.length ?? 0) === 0 ? 'Add at least one time window, or skip for now.' : `${slots.data?.length} window${slots.data?.length === 1 ? '' : 's'} added`}</span>
                <button type="button" className="onboarding-primary" onClick={() => setStep(2)}>{(slots.data?.length ?? 0) === 0 ? 'Skip for now' : 'Continue'}</button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="portal-stack">
              <TeacherCourses accessToken={accessToken} />
              <ActionFeedback error={actions.error} notice={actions.notice} />
              <div className="onboarding-nav">
                <button type="button" className="portal-button-secondary onboarding-secondary" onClick={() => setStep(1)}>Back</button>
                <span className="portal-muted">{(courses.data?.length ?? 0) === 0 ? 'Add the courses you teach, or skip for now.' : `${courses.data?.length} course${courses.data?.length === 1 ? '' : 's'} added`}</span>
                <button type="button" className="onboarding-primary" onClick={finish} disabled={actions.busy}>
                  {actions.busy ? 'Finishing…' : (courses.data?.length ?? 0) === 0 ? 'Skip and finish' : 'Finish setup'}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

function RegionStep({ profile, accessToken, onDone }: { profile: TeacherProfile; accessToken: string; onDone: () => void }) {
  const queryClient = useQueryClient()
  const actions = usePortalActions()
  const initialZone = profile.timeZone && profile.timeZone !== 'UTC' ? profile.timeZone : browserTimeZone()
  const [timeZone, setTimeZone] = useState(initialZone)
  const [currency, setCurrency] = useState(profile.currency && profile.currency !== 'USD' ? profile.currency : guessCurrency(initialZone))
  const [meetingUrl, setMeetingUrl] = useState(profile.meetingUrl ?? '')
  const zones = timeZoneOptions(timeZone)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = await actions.execute(
      () => patchJson('/teacher/profile', { meetingUrl, timeZone, currency }, accessToken),
      'Saved',
    )
    if (result) {
      await queryClient.invalidateQueries({ queryKey: ['portal-data', 'teacher'] })
      onDone()
    }
  }

  return (
    <section className="portal-panel">
      <header className="portal-panel-header">
        <h2>Where and how you teach</h2>
        <p>Class times follow your time zone. Every fee, payment and invoice you see will use the currency you pick here.</p>
      </header>
      <form className="portal-form-grid" onSubmit={submit}>
        <label>Time zone
          <select value={timeZone} onChange={(event) => {
            setTimeZone(event.target.value)
            setCurrency(guessCurrency(event.target.value))
          }}>
            {zones.map((zone) => <option key={zone} value={zone}>{zone.replace(/_/g, ' ')}</option>)}
          </select>
        </label>
        <label>Currency for fees and payments
          <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
            {CURRENCIES.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
          </select>
        </label>
        <label className="portal-form-wide">Google Meet or Zoom link
          <input type="url" value={meetingUrl} onChange={(event) => setMeetingUrl(event.target.value)} placeholder="https://meet.google.com/..." required />
        </label>
        <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Save and continue'}</button>
      </form>
      <ActionFeedback error={actions.error} notice={null} />
    </section>
  )
}

