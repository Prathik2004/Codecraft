import { useState, type FormEvent } from 'react'
import { QuizBuilder } from './QuizBuilder'
import {
  useCreateAssignmentMutation,
  useCreateQuizMutation,
  useGetLessonPreparedWorkQuery,
  useRemovePreparedWorkMutation,
  type PreparedWork,
} from '../store/api'
import { QueryFeedback } from '../pages/PortalShared'
import type { usePortalActions } from '../pages/portal-utils'

interface Props {
  courseId: string
  lessonId: string
  actions: ReturnType<typeof usePortalActions>
  /** Quizzes made before prepared work existed: students already see them. */
  sharedQuizzes: { id: string; title: string; questionCount: number }[]
}

/**
 * Homework and assessments a teacher prepares for one class. Students don't see them until the
 * teacher picks one at the end of a live class and assigns it.
 */
export function PreparedWorkEditor({ courseId, lessonId, actions, sharedQuizzes }: Props) {
  const prepared = useGetLessonPreparedWorkQuery(lessonId)
  const [createAssignment] = useCreateAssignmentMutation()
  const [createQuiz] = useCreateQuizMutation()
  const [removePreparedWork] = useRemovePreparedWorkMutation()
  const [formKey, setFormKey] = useState(0)
  const items = prepared.data ?? []
  const homework = items.filter((item) => item.kind === 'HOMEWORK')
  const assessments = items.filter((item) => item.kind === 'ASSESSMENT')

  const addHomework = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const created = await actions.execute(
      () => createAssignment({
        courseId,
        lessonId,
        isTemplate: true,
        title: String(values.get('title') ?? '').trim(),
        instructions: String(values.get('instructions') ?? '').trim(),
        maxScore: Number(values.get('maxScore')) || undefined,
      }).unwrap(),
      'Homework saved. Assign it at the end of a live class.',
    )
    if (created) setFormKey((key) => key + 1)
  }

  const remove = (item: PreparedWork) => actions.execute(
    () => removePreparedWork({ kind: item.kind, id: item.id }).unwrap(),
    `${item.kind === 'HOMEWORK' ? 'Homework' : 'Assessment'} removed. Students who already have it keep it.`,
  )

  const row = (item: PreparedWork, detail: string) => (
    <article className="portal-list-item" key={item.id}>
      <div><strong>{item.title}</strong><span>{detail}</span></div>
      <button type="button" className="portal-button-secondary" disabled={actions.busy} onClick={() => void remove(item)}>
        Remove {item.kind === 'HOMEWORK' ? 'homework' : 'assessment'}
      </button>
    </article>
  )

  return (
    <>
      <section>
        <h3>Homework for after class</h3>
        <p className="portal-modal-hint">Prepare as many as you like. At the end of a live class you pick one and assign it to that student.</p>
        <form key={formKey} className="portal-modal-form" onSubmit={(event) => void addHomework(event)}>
          <label>Homework title<input name="title" minLength={2} maxLength={160} required placeholder="e.g. Loops practice" /></label>
          <label>Instructions<textarea name="instructions" rows={3} maxLength={8_000} required placeholder="What should the learner do?" /></label>
          <label>Maximum score<input name="maxScore" type="number" min="1" max="10000" defaultValue="100" /></label>
          <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Save homework'}</button>
        </form>
        <QueryFeedback loading={prepared.isLoading} error={prepared.error} />
        {prepared.isSuccess && (homework.length === 0
          ? <p className="portal-modal-hint">No homework prepared for this class yet.</p>
          : <div className="portal-list">{homework.map((item) => row(item, `Out of ${item.maxScore ?? 100}`))}</div>)}
      </section>
      <section>
        <h3>Assessments for after class</h3>
        <p className="portal-modal-hint">Quizzes saved here are only seen by a student once you assign them from a live class.</p>
        <QuizBuilder
          busy={actions.busy}
          onSubmit={async (quiz) => Boolean(await actions.execute(
            () => createQuiz({ courseId, lessonId, isTemplate: true, title: quiz.title, questions: quiz.questions }).unwrap(),
            `Assessment saved with ${quiz.questions.length} question${quiz.questions.length === 1 ? '' : 's'}`,
          ))}
        />
        {prepared.isSuccess && (assessments.length === 0
          ? <p className="portal-modal-hint">No assessments prepared for this class yet.</p>
          : (
            <div className="portal-list">
              {assessments.map((item) => row(item, `${item.questionCount ?? 0} question${item.questionCount === 1 ? '' : 's'}`))}
            </div>
          ))}
        {sharedQuizzes.length > 0 && (
          <>
            <p className="portal-modal-hint">Earlier quizzes for this class, already visible to every student in the course:</p>
            <div className="portal-list">
              {sharedQuizzes.map((quiz) => (
                <article className="portal-list-item" key={quiz.id}>
                  <div><strong>{quiz.title}</strong></div>
                  <span>{quiz.questionCount} question{quiz.questionCount === 1 ? '' : 's'}</span>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </>
  )
}
