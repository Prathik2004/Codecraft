import { Plus, Trash2, X } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'

const MIN_OPTIONS = 2
const MAX_OPTIONS = 6
const DEFAULT_OPTIONS = 4
const MAX_QUESTIONS = 30

// Keys keep each row's identity stable while rows are added and removed.
let keyCounter = 0
const nextKey = () => ++keyCounter

function newQuestion(): Question {
  return {
    key: nextKey(),
    prompt: '',
    options: Array.from({ length: DEFAULT_OPTIONS }, () => ({ key: nextKey(), text: '' })),
    correct: null,
  }
}

export interface QuizDraft {
  title: string
  questions: { prompt: string; choices: string[]; correctChoice: number }[]
}

interface Question {
  key: number
  prompt: string
  options: { key: number; text: string }[]
  correct: number | null
}

interface Props {
  busy: boolean
  /** Resolves true when the quiz was saved, so the builder can start over. */
  onSubmit: (quiz: QuizDraft) => Promise<boolean>
  /** A saved quiz to edit. Leave out to build a new quiz. */
  initial?: QuizDraft
  /** Shown as a Cancel button next to save when given. */
  onCancel?: () => void
}

function questionsFrom(quiz: QuizDraft): Question[] {
  return quiz.questions.map((question) => ({
    key: nextKey(),
    prompt: question.prompt,
    options: question.choices.map((text) => ({ key: nextKey(), text })),
    correct: question.correctChoice,
  }))
}

/**
 * Builds a quiz of any number of multiple-choice questions. Each question has its own
 * options and exactly one marked-correct option.
 */
export function QuizBuilder({ busy, onSubmit, initial, onCancel }: Props) {
  const id = useId()
  const editing = initial !== undefined
  const [title, setTitle] = useState(initial?.title ?? '')
  const [questions, setQuestions] = useState<Question[]>(() =>
    initial && initial.questions.length > 0 ? questionsFrom(initial) : [newQuestion()],
  )
  const [problem, setProblem] = useState<string | null>(null)

  const update = (key: number, change: (question: Question) => Question) =>
    setQuestions((current) => current.map((question) => (question.key === key ? change(question) : question)))

  const reset = () => {
    setTitle('')
    setQuestions([newQuestion()])
    setProblem(null)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const quiz: QuizDraft = { title: title.trim(), questions: [] }

    for (const [index, question] of questions.entries()) {
      const number = index + 1
      const prompt = question.prompt.trim()
      // Blank options are dropped, so the marked answer has to be re-pointed afterwards.
      const filled = question.options
        .map((option, position) => ({ text: option.text.trim(), position }))
        .filter((option) => option.text !== '')
      if (!prompt) return setProblem(`Write the question text for question ${number}.`)
      if (filled.length < MIN_OPTIONS) return setProblem(`Question ${number} needs at least ${MIN_OPTIONS} options.`)
      if (new Set(filled.map((option) => option.text.toLowerCase())).size !== filled.length) {
        return setProblem(`Question ${number} has two options with the same text.`)
      }
      const correctChoice = filled.findIndex((option) => option.position === question.correct)
      if (correctChoice < 0) return setProblem(`Mark the correct answer for question ${number}.`)
      quiz.questions.push({ prompt, choices: filled.map((option) => option.text), correctChoice })
    }

    setProblem(null)
    if (await onSubmit(quiz)) reset()
  }

  return (
    <form className="portal-modal-form quiz-builder" onSubmit={(event) => void submit(event)} noValidate>
      <label>Quiz title<input value={title} onChange={(event) => setTitle(event.target.value)} required minLength={2} maxLength={160} /></label>

      <ol className="quiz-question-list">
        {questions.map((question, index) => {
          const group = `${id}-q${question.key}`
          return (
            <li className="quiz-question" key={question.key}>
              <div className="quiz-question-head">
                <strong>Question {index + 1}</strong>
                {questions.length > 1 && (
                  <button
                    type="button"
                    className="quiz-icon-button"
                    aria-label={`Remove question ${index + 1}`}
                    onClick={() => setQuestions((current) => current.filter((item) => item.key !== question.key))}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
              <label>Question text
                <input
                  value={question.prompt}
                  onChange={(event) => update(question.key, (item) => ({ ...item, prompt: event.target.value }))}
                  maxLength={2000}
                />
              </label>

              <fieldset className="quiz-options">
                <legend>Options: select the correct answer</legend>
                {question.options.map((option, position) => (
                  <div className="quiz-option" key={option.key}>
                    <input
                      type="radio"
                      name={group}
                      checked={question.correct === position}
                      onChange={() => update(question.key, (item) => ({ ...item, correct: position }))}
                      aria-label={`Mark option ${position + 1} of question ${index + 1} as the correct answer`}
                    />
                    <input
                      className="quiz-option-text"
                      value={option.text}
                      onChange={(event) =>
                        update(question.key, (item) => ({
                          ...item,
                          options: item.options.map((entry) => (entry.key === option.key ? { ...entry, text: event.target.value } : entry)),
                        }))
                      }
                      maxLength={500}
                      placeholder={`Option ${position + 1}`}
                      aria-label={`Option ${position + 1} of question ${index + 1}`}
                    />
                    {question.options.length > MIN_OPTIONS && (
                      <button
                        type="button"
                        className="quiz-icon-button"
                        aria-label={`Remove option ${position + 1} of question ${index + 1}`}
                        onClick={() =>
                          update(question.key, (item) => ({
                            ...item,
                            options: item.options.filter((entry) => entry.key !== option.key),
                            // Removing the marked option clears the answer; removing one above it shifts the index.
                            correct: item.correct === null || item.correct === position
                              ? null
                              : item.correct > position ? item.correct - 1 : item.correct,
                          }))
                        }
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
                {question.options.length < MAX_OPTIONS && (
                  <button
                    type="button"
                    className="portal-button-secondary quiz-add"
                    onClick={() =>
                      update(question.key, (item) => ({
                        ...item,
                        options: [...item.options, { key: nextKey(), text: '' }],
                      }))
                    }
                  >
                    <Plus size={15} aria-hidden="true" /> Add option
                  </button>
                )}
              </fieldset>
            </li>
          )
        })}
      </ol>

      {questions.length < MAX_QUESTIONS && (
        <button
          type="button"
          className="portal-button-secondary quiz-add"
          onClick={() => setQuestions((current) => [...current, newQuestion()])}
        >
          <Plus size={15} aria-hidden="true" /> Add question
        </button>
      )}

      <p className="quiz-summary" role="status">
        {questions.length} question{questions.length === 1 ? '' : 's'}
      </p>
      {problem && <p className="reference-request-error" role="alert">{problem}</p>}
      <div className="portal-actions-row">
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save quiz' : 'Create quiz'}</button>
        {onCancel && (
          <button type="button" className="portal-button-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        )}
      </div>
    </form>
  )
}
