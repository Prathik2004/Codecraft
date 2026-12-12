import { Check, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { getErrorMessage } from '../lib/api-error'
import { useCreateAssignmentMutation } from '../store/api'
import type { AgendaItem } from './live-types'

interface Props {
  isTeacher: boolean
  agenda: AgendaItem[]
  onSaveAgenda: (items: AgendaItem[]) => Promise<void>
  initialNotes: string
  onSaveNotes: (text: string) => Promise<void>
  homework: { courseId: string; lessonId?: string; childId: string; lessonTitle?: string; instructions?: string }
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** The class plan: agenda for everyone, plus the teacher's notes for the parent and a homework form. */
export function PlanPanel({ isTeacher, agenda, onSaveAgenda, initialNotes, onSaveNotes, homework }: Props) {
  const [newItem, setNewItem] = useState('')
  const [agendaError, setAgendaError] = useState<string | null>(null)

  const save = (items: AgendaItem[]) => {
    setAgendaError(null)
    onSaveAgenda(items).catch((cause: unknown) => setAgendaError(cause instanceof Error ? cause.message : 'The agenda could not be saved'))
  }

  const add = (event: FormEvent) => {
    event.preventDefault()
    const text = newItem.trim()
    if (!text || agenda.length >= 20) return
    save([...agenda, { id: newId(), text, done: false }])
    setNewItem('')
  }

  const done = agenda.filter((item) => item.done).length

  return (
    <div className="live-plan">
      <section>
        <h3>Agenda {agenda.length > 0 && <small>{done}/{agenda.length} done</small>}</h3>
        {agenda.length === 0 && <p className="live-muted">{isTeacher ? 'Add what you’ll cover today. The student sees it too.' : 'Your teacher hasn’t added an agenda.'}</p>}
        <ul className="live-agenda">
          {agenda.map((item) => (
            <li key={item.id} className={item.done ? 'is-done' : ''}>
              {isTeacher ? (
                <>
                  <label>
                    <input type="checkbox" checked={item.done} onChange={() => save(agenda.map((other) => (other.id === item.id ? { ...other, done: !other.done } : other)))} />
                    <span>{item.text}</span>
                  </label>
                  <button type="button" className="live-icon-button" aria-label={`Remove ${item.text}`} title="Remove" onClick={() => save(agenda.filter((other) => other.id !== item.id))}>
                    <Trash2 size={14} />
                  </button>
                </>
              ) : (
                <span className="live-agenda-item">{item.done ? <Check size={14} aria-label="done" /> : <span className="live-agenda-dot" aria-hidden="true" />} {item.text}</span>
              )}
            </li>
          ))}
        </ul>
        {isTeacher && agenda.length < 20 && (
          <form className="live-inline-form" onSubmit={add}>
            <label className="live-visually-hidden" htmlFor="live-agenda-input">New agenda item</label>
            <input id="live-agenda-input" value={newItem} maxLength={200} onChange={(event) => setNewItem(event.target.value)} placeholder="e.g. Practise for-loops" />
            <button type="submit" className="live-icon-button" aria-label="Add to agenda" title="Add to agenda" disabled={!newItem.trim()}><Plus size={16} /></button>
          </form>
        )}
        {agendaError && <p className="live-error">{agendaError}</p>}
      </section>
      {isTeacher && <NotesSection initialNotes={initialNotes} onSave={onSaveNotes} />}
      {isTeacher && <HomeworkSection {...homework} />}
    </div>
  )
}

function NotesSection({ initialNotes, onSave }: { initialNotes: string; onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState(initialNotes)
  const [state, setState] = useState<'saved' | 'saving' | 'error' | 'idle'>('idle')
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(text)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const change = (value: string) => {
    setText(value)
    latest.current = value
    setState('saving')
    window.clearTimeout(timer.current)
    // Saved a second after you stop typing.
    timer.current = window.setTimeout(() => {
      onSave(latest.current).then(() => setState('saved')).catch(() => setState('error'))
    }, 1_000)
  }

  return (
    <section>
      <h3>Notes for the parent <small>{state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'error' ? 'Not saved, keep typing to retry' : ''}</small></h3>
      <label className="live-visually-hidden" htmlFor="live-notes">Notes for the parent</label>
      <textarea id="live-notes" value={text} maxLength={10_000} rows={5} onChange={(event) => change(event.target.value)} placeholder="What went well, what to practise. The parent sees this after class." />
    </section>
  )
}

function inAWeek() {
  const date = new Date(Date.now() + 7 * 86_400_000)
  date.setHours(18, 0, 0, 0)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function HomeworkSection({ courseId, lessonId, childId, lessonTitle, instructions }: Props['homework']) {
  const [title, setTitle] = useState(lessonTitle ? `Homework: ${lessonTitle}` : '')
  const [body, setBody] = useState(instructions ?? '')
  const [dueAt, setDueAt] = useState(inAWeek)
  const [createAssignment, result] = useCreateAssignmentMutation()
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  // Fill in the lesson's homework once it loads, unless the teacher already typed something.
  useEffect(() => {
    if (lessonTitle) setTitle((current) => current || `Homework: ${lessonTitle}`)
    if (instructions) setBody((current) => current || instructions)
  }, [instructions, lessonTitle])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setMessage(null)
    try {
      await createAssignment({
        courseId,
        lessonId,
        targetChildIds: [childId],
        title: title.trim(),
        instructions: body.trim(),
        dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
      }).unwrap()
      setMessage({ kind: 'ok', text: 'Homework assigned. It’s in the student’s portal now.' })
    } catch (cause) {
      setMessage({ kind: 'error', text: getErrorMessage(cause, 'The homework could not be assigned.') })
    }
  }

  return (
    <section>
      <h3>Assign homework</h3>
      <form className="live-form" onSubmit={(event) => void submit(event)}>
        <label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} minLength={2} maxLength={160} required /></label>
        <label>Instructions<textarea value={body} onChange={(event) => setBody(event.target.value)} rows={4} maxLength={8_000} required /></label>
        <label>Due<input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label>
        <button type="submit" className="live-button" disabled={result.isLoading || title.trim().length < 2 || !body.trim()}>
          {result.isLoading ? 'Assigning…' : 'Assign homework'}
        </button>
      </form>
      {message && <p className={message.kind === 'ok' ? 'live-notice' : 'live-error'} role="status">{message.text}</p>}
    </section>
  )
}
