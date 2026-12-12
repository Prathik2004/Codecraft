import { Clock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

interface Props {
  scheduledAt: string
  durationMinutes: number
  /** Called once when five minutes are left. */
  onWrapUp?: () => void
}

function format(milliseconds: number) {
  const total = Math.round(Math.abs(milliseconds) / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Time left in the class, counting into overtime once the scheduled end passes. */
export function ClassTimer({ scheduledAt, durationMinutes, onWrapUp }: Props) {
  const end = new Date(scheduledAt).getTime() + durationMinutes * 60_000
  const [now, setNow] = useState(() => Date.now())
  const warned = useRef(false)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  const left = end - now
  const started = now >= new Date(scheduledAt).getTime()

  useEffect(() => {
    if (!warned.current && left <= 5 * 60_000 && left > 4 * 60_000) {
      warned.current = true
      onWrapUp?.()
    }
  }, [left, onWrapUp])

  const tone = left < 0 ? 'is-over' : left <= 5 * 60_000 ? 'is-soon' : ''
  return (
    <span className={`live-timer ${tone}`} title={`Class ends at ${new Date(end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}>
      <Clock size={14} aria-hidden="true" />
      {!started ? `Starts in ${format(new Date(scheduledAt).getTime() - now)}` : left >= 0 ? `${format(left)} left` : `${format(left)} over`}
    </span>
  )
}
