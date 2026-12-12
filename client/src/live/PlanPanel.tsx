import { Check, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { getErrorMessage } from '../lib/api-error'
import {
  useAssignLiveWorkMutation,
  useCreateAssignmentMutation,
  useGetLivePreparedWorkQuery,
  type PreparedWork,
} from '../store/api'
import type { AgendaItem } from './live-types'

interface Props {
  isTeacher: boolean
  agenda: AgendaItem[]
  onSaveAgenda: (items: AgendaItem[]) => Promise<void>
  initialNotes: string
  onSaveNotes: (text: string) => Promise<void>
  homework: { classId: string; courseId: string; lessonId?: string; childId: string; lessonTitle?: string; instructions?: string }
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

const WRITE_NEW = 'new'

/**
 * Homework at the end of class. Teachers prepare homework and assessments for each class ahead of time
 * (in the course's class editor); here they pick one, set the due date and assign it to this student.
 * Writing a one-off homework is still possible.
 */
export function HomeworkSection({ classId, courseId, lessonId, childId, lessonTitle, instructions }: Props['homework']) {
  const prepared = useGetLivePreparedWorkQuery(classId, { skip: !classId })
  const [assignWork, assigning] = useAssignLiveWorkMutation()
  const [createAssignment, creating] = useCreateAssignmentMutation()
  const [choice, setChoice] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [dueAt, setDueAt] = useState(inAWeek)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const items = prepared.data?.items ?? []
  const classLessonId = prepared.data?.lessonId ?? lessonId ?? null
  const forThisClass = items.filter((item) => item.lessonId && item.lessonId === classLessonId)
  const otherClasses = items.filter((item) => !item.lessonId || item.lessonId !== classLessonId)
  const firstOpen = forThisClass.find((item) => !item.assignedAt) ?? otherClasses.find((item) => !item.assignedAt)
  const value = choice || (prepared.isSuccess ? (firstOpen ? keyOf(firstOpen) : WRITE_NEW) : '')
  const selected = items.find((item) => keyOf(item) === value) ?? null
  const writingNew = value === WRITE_NEW
  const busy = assigning.isLoading || creating.isLoading

  const pick = (next: string) => {
    setChoice(next)
    setMessage(null)
    if (next === WRITE_NEW) {
      setTitle((current) => current || (lessonTitle ? `Homework: ${lessonTitle}` : ''))
      setBody((current) => current || instructions || '')
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setMessage(null)
    const due = dueAt ? new Date(dueAt).toISOString() : undefined
    try {
      if (writingNew) {
        await createAssignment({ courseId, lessonId, targetChildIds: [childId], title: title.trim(), instructions: body.trim(), dueAt: due }).unwrap()
        setMessage({ kind: 'ok', text: 'Homework assigned. It’s in the student’s portal now.' })
        return
      }
      if (!selected) return
      await assignWork({ classId, kind: selected.kind, templateId: selected.id, dueAt: due }).unwrap()
      setChoice('')
      setMessage({
        kind: 'ok',
        text: `${selected.kind === 'HOMEWORK' ? 'Homework' : 'Assessment'} “${selected.title}” assigned. It’s in the student’s portal now.`,
      })
    } catch (cause) {
      setMessage({ kind: 'error', text: getErrorMessage(cause, 'This could not be assigned. Try again.') })
    }
  }

  const option = (item: PreparedWork) => (
    <option key={keyOf(item)} value={keyOf(item)} disabled={Boolean(item.assignedAt)}>
      {item.kind === 'HOMEWORK' ? 'Homework' : 'Assessment'}: {item.title}
      {item.kind === 'ASSESSMENT' && item.questionCount ? ` (${item.questionCount} question${item.questionCount === 1 ? '' : 's'})` : ''}
      {item.assignedAt ? ' · already assigned' : ''}
    </option>
  )

  return (
    <section>
      <h3>Assign homework</h3>
      {prepared.isLoading && <p className="live-muted">Loading prepared homework…</p>}
      {prepared.isError && <p className="live-error">{getErrorMessage(prepared.error, 'Prepared homework could not be loaded.')}</p>}
      {prepared.isSuccess && (
        <form className="live-form" onSubmit={(event) => void submit(event)}>
          <label>Homework or assessment
            <select value={value} onChange={(event) => pick(event.target.value)}>
              {forThisClass.length > 0 && (
                <optgroup label={`This class${lessonTitle ? `: ${lessonTitle}` : ''}`}>{forThisClass.map(option)}</optgroup>
              )}
              {otherClasses.length > 0 && (
                <optgroup label="Other classes in this course">{otherClasses.map(option)}</optgroup>
              )}
              <option value={WRITE_NEW}>Write a new homework…</option>
            </select>
          </label>
          {items.length === 0 && (
            <p className="live-muted">
              Nothing is prepared for this course yet. You can add homework and assessments to each class in the course editor, then pick them here.
            </p>
          )}
          {selected && (
            <div className="live-prepared-preview">
              {selected.kind === 'HOMEWORK'
                ? <p className="live-pre">{selected.instructions}</p>
                : <p>A quiz with {selected.questionCount} question{selected.questionCount === 1 ? '' : 's'}. It’s marked automatically.</p>}
            </div>
          )}
          {writingNew && (
            <>
              <label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} minLength={2} maxLength={160} required /></label>
              <label>Instructions<textarea value={body} onChange={(event) => setBody(event.target.value)} rows={4} maxLength={8_000} required /></label>
            </>
          )}
          <label>Due<input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label>
          <button
            type="submit"
            className="live-button"
            disabled={busy || (writingNew ? title.trim().length < 2 || !body.trim() : !selected || Boolean(selected.assignedAt))}
          >
            {busy ? 'Assigning…' : selected?.kind === 'ASSESSMENT' ? 'Assign assessment' : 'Assign homework'}
          </button>
        </form>
      )}
      {message && <p className={message.kind === 'ok' ? 'live-notice' : 'live-error'} role="status">{message.text}</p>}
    </section>
  )
}

function keyOf(item: PreparedWork) {
  return `${item.kind}:${item.id}`
}
