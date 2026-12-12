import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PageSkeleton } from '../components/Skeleton'
import { getErrorMessage } from '../lib/api-error'
import { useGetLiveTimelineQuery, type LiveTimeline } from '../store/api'
import '../LiveClass.css'

function time(value: string) {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

type Entry = { at: string; kind: 'event' | 'chat' | 'caption' | 'whiteboard'; text: string; who?: string; image?: string }

const EVENT_TEXT: Record<NonNullable<LiveTimeline['events']>[number]['type'], string> = {
  JOINED: 'joined the class',
  LEFT: 'left the class',
  FOCUS_LOST: 'switched to another tab',
  FOCUS_BACK: 'came back to the class',
}

function whoFor(role: string, data: LiveTimeline) {
  if (role === 'TEACHER') return data.teacherName
  if (role === 'OBSERVER') return 'A parent (watching)'
  return data.studentName
}

/**
 * Everything a class left behind. Teachers see when people came and went, tab switches, notes, the
 * agenda, the code written together and whiteboard pictures. Parents and students see only the chat
 * and the transcript (the server sends nothing else to them).
 */
export function LiveTimelinePage({ role }: { role: 'TEACHER' | 'PARENT' }) {
  const { classId = '' } = useParams()
  const timeline = useGetLiveTimelineQuery(classId, { skip: !classId })
  const [filter, setFilter] = useState<'all' | 'chat' | 'caption'>('all')
  const portalPath = role === 'TEACHER' ? '/teacher' : '/parent'
  const data = timeline.data

  const entries = useMemo<Entry[]>(() => {
    if (!data) return []
    const all: Entry[] = [
      ...(data.events ?? []).map((event) => ({ at: event.at, kind: 'event' as const, who: whoFor(event.role, data), text: EVENT_TEXT[event.type] })),
      ...data.chat.map((message) => ({ at: message.sentAt, kind: 'chat' as const, who: message.senderName, text: message.text })),
      ...data.transcript.map((line) => ({ at: line.at, kind: 'caption' as const, who: line.speakerName, text: line.text })),
      ...(data.whiteboards ?? []).map((board) => ({ at: board.takenAt, kind: 'whiteboard' as const, text: board.reason === 'CLEARED' ? 'Whiteboard before it was cleared' : 'Whiteboard at the end of class', image: board.image })),
    ]
    return all.sort((a, b) => a.at.localeCompare(b.at))
  }, [data])

  if (timeline.isLoading) return <PageSkeleton label="Loading the class timeline" />
  if (timeline.error || !data) {
    return (
      <div className="live-page live-message-page">
        <h1>We couldn’t open this timeline</h1>
        <p>{getErrorMessage(timeline.error, 'The class was not found, or it isn’t one of yours.')}</p>
        <Link className="live-button" to={portalPath}>Back to your portal</Link>
      </div>
    )
  }

  const shown = entries.filter((entry) => filter === 'all' || entry.kind === filter)
  const attendanceText = data.attendance?.firstJoinedAt
    ? `${data.studentName} joined at ${time(data.attendance.firstJoinedAt)} and was in class for ${data.attendance.minutesInClass} min.`
    : `${data.studentName} didn’t join the live room.`
  const agenda = data.agenda ?? []

  return (
    <div className="live-page live-timeline">
      <header className="live-timeline-header">
        <Link className="live-link" to={portalPath}>← Back to your portal</Link>
        <span className="live-eyebrow">Class timeline</span>
        <h1>{data.classSession.title || 'Live class'}</h1>
        <p>{new Date(data.classSession.scheduledAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {data.teacherName} with {data.studentName}</p>
      </header>

      <div className={data.restricted ? 'live-timeline-grid is-single' : 'live-timeline-grid'}>
        {!data.restricted && <div className="live-timeline-side">
          <section className="live-card">
            <h2>Attendance</h2>
            <p>{attendanceText}</p>
          </section>
          <section className="live-card">
            <h2>Teacher’s notes</h2>
            {data.notes ? <p className="live-pre">{data.notes}</p> : <p className="live-muted">No notes for this class.</p>}
          </section>
          {agenda.length > 0 && (
            <section className="live-card">
              <h2>Agenda</h2>
              <ul className="live-agenda is-static">
                {agenda.map((item) => <li key={item.id} className={item.done ? 'is-done' : ''}>{item.done ? '✓' : '○'} {item.text}</li>)}
              </ul>
            </section>
          )}
          {data.code && (
            <section className="live-card">
              <h2>Code written together {data.codeLanguage && <small>{data.codeLanguage}</small>}</h2>
              <pre className="live-timeline-code">{data.code}</pre>
            </section>
          )}
        </div>}

        <section className="live-card live-timeline-feed">
          <div className="live-timeline-feed-header">
            <h2>{data.restricted ? 'Chat and transcript' : 'What happened'}</h2>
            <div className="live-segmented" role="group" aria-label="Show">
              {(['all', 'chat', 'caption'] as const).map((value) => (
                <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>
                  {value === 'all' ? 'Everything' : value === 'chat' ? 'Chat' : 'Transcript'}
                </button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="live-muted">{filter === 'caption' ? 'Captions weren’t turned on in this class.' : 'Nothing was recorded for this class yet.'}</p>
          ) : (
            <ol className="live-feed">
              {shown.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className={`live-feed-${entry.kind}`}>
                  <time dateTime={entry.at}>{time(entry.at)}</time>
                  <div>
                    {entry.kind === 'event' ? (
                      <p className="live-muted">{entry.who} {entry.text}</p>
                    ) : entry.kind === 'whiteboard' ? (
                      <>
                        <p>{entry.text}</p>
                        <a href={entry.image} target="_blank" rel="noreferrer" download={`whiteboard-${index + 1}.webp`}>
                          <img src={entry.image} alt={entry.text} className="live-feed-image" />
                        </a>
                      </>
                    ) : (
                      <p><strong>{entry.who}</strong>{entry.kind === 'caption' && <small> (said)</small>}: {entry.text}</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  )
}
