import { useEffect, useState, type FormEvent } from 'react'
import {
  useAddLessonResourceMutation,
  useCreateCourseMutation,
  useCreateLessonMutation,
  useCreateModuleMutation,
  useCreateQuizMutation,
  useDeleteQuizMutation,
  useGetTeacherCoursesQuery,
  useGetTeacherCurriculumQuery,
  useGetTeacherQuizzesQuery,
  useUpdateLessonMutation,
  useUpdateQuizMutation,
  useUploadLessonAssetMutation,
} from '../../store/api'
import {
  ActionFeedback,
  EmptyState,
  Panel,
  PortalDialog,
  QueryFeedback,
} from '../PortalShared'
import { FileDropzone } from '../../components/FileDropzone'
import { QuizBuilder, type QuizDraft } from '../../components/QuizBuilder'
import {
  asArray,
  asObject,
  idOf,
  usePortalActions,
  valueText,
  safeHref,
} from '../portal-utils'
import type { ApiObject } from '../portal-utils'

/** A saved quiz as the quiz builder edits it. */
function quizDraftOf(quiz: ApiObject): QuizDraft {
  return {
    title: valueText(quiz.title, ''),
    questions: asArray(quiz.questions).map((question) => ({
      prompt: valueText(question.prompt, ''),
      choices: Array.isArray(question.choices) ? question.choices.map(String) : [],
      correctChoice: Number(question.correctChoice) || 0,
    })),
  }
}

export function TeacherCourses({ accessToken }: { accessToken: string | null }) {
  const actions = usePortalActions()
  const courses = useGetTeacherCoursesQuery(undefined, { skip: !accessToken })
  const [createCourseRequest] = useCreateCourseMutation()
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const courseId = selectedCourseId
  const curriculum = useGetTeacherCurriculumQuery(courseId, { skip: !accessToken || !courseId })

  const createCourse = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const result = await actions.execute(
      () => createCourseRequest({
        title: values.get('title'),
        description: values.get('description'),
        classCount: Number(values.get('classCount')),
      }).unwrap(),
      'Course created',
    )
    if (result) {
      form.reset()
      setSelectedCourseId(idOf(result))
    }
  }

  return (
    <div className="portal-stack">
      <Panel title="Create a course" description="Set a course name and class count before enrolling learners.">
        <form className="portal-form-grid" onSubmit={createCourse}>
          <label>Course name<input name="title" required minLength={2} maxLength={160} /></label>
          <label>Number of classes<input name="classCount" type="number" min="1" max="200" required /></label>
          <label className="portal-form-wide">Description<textarea name="description" rows={3} maxLength={4000} required placeholder="What students will learn in this course" /></label>
          <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Create course'}</button>
        </form>
        <ActionFeedback error={actions.error} notice={actions.notice} />
      </Panel>
      <Panel title="Courses & activities">
        <QueryFeedback loading={courses.isLoading} error={courses.error} shape="accordion" />
        {courses.data && asArray(courses.data).length === 0 && <EmptyState>No courses yet.</EmptyState>}
        <div className="portal-course-accordion-list">
          {asArray(courses.data).map((course) => (
            <article className={`portal-course-accordion ${courseId === idOf(course) ? 'is-open' : ''}`} key={idOf(course)}>
              <button
                type="button"
                className="portal-course-trigger"
                aria-expanded={courseId === idOf(course)}
                aria-controls={`teacher-course-${idOf(course)}`}
                onClick={() => setSelectedCourseId(courseId === idOf(course) ? '' : idOf(course))}
              >
                <span className="portal-course-trigger-copy">
                  <strong>{valueText(course.title)}</strong>
                  <span>{valueText(course.classCount, '—')} planned classes · {valueText(course.description, 'Course')}</span>
                </span>
                <span className="portal-course-chevron" aria-hidden="true">{courseId === idOf(course) ? '−' : '+'}</span>
              </button>
              {courseId === idOf(course) && (
                <div className="portal-course-content" id={`teacher-course-${idOf(course)}`}>
                  <CourseCurriculum
                    accessToken={accessToken}
                    courseId={courseId}
                    curriculum={curriculum}
                    actions={actions}
                  />
                </div>
              )}
            </article>
          ))}
        </div>
      </Panel>
    </div>
  )
}

function CourseCurriculum({
  accessToken,
  courseId,
  curriculum,
  actions,
}: {
  accessToken: string | null
  courseId: string
  curriculum: { data?: unknown; isLoading: boolean; error?: unknown }
  actions: ReturnType<typeof usePortalActions>
}) {
  const [lessonEditor, setLessonEditor] = useState<{ module: ApiObject; lesson?: ApiObject; classNumber: number } | null>(null)
  const [creatingDefaultContainer, setCreatingDefaultContainer] = useState(false)
  const data = asObject(curriculum.data)
  const course = asObject(data.course)
  const modules = asArray(data.modules)
  const quizzes = useGetTeacherQuizzesQuery(undefined, { skip: !accessToken })
  const [createModule] = useCreateModuleMutation()
  const [createLesson] = useCreateLessonMutation()
  const [updateLesson] = useUpdateLessonMutation()
  const [uploadLessonAsset] = useUploadLessonAssetMutation()
  const [addLessonResource] = useAddLessonResourceMutation()
  const [createQuiz] = useCreateQuizMutation()
  const [updateQuiz] = useUpdateQuizMutation()
  const [deleteQuiz] = useDeleteQuizMutation()
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null)
  const [deletingQuizId, setDeletingQuizId] = useState<string | null>(null)
  useEffect(() => {
    if (
      curriculum.isLoading
      || curriculum.data === undefined
      || modules.length > 0
      || creatingDefaultContainer
    ) return
    setCreatingDefaultContainer(true)
    // Saving the module refreshes the curriculum on its own.
    void createModule({ courseId, body: { title: 'Course classes', position: 0 } })
      .unwrap()
      .catch(() => undefined)
      .finally(() => setCreatingDefaultContainer(false))
  }, [courseId, createModule, curriculum, creatingDefaultContainer, modules.length])
  const classEntries = modules.flatMap((module) =>
    asArray(module.lessons).map((lesson) => ({ module, lesson })),
  )
  const requestedClassCount = Number(course.classCount)
  const plannedClassCount = Math.max(
    Number.isInteger(requestedClassCount) && requestedClassCount > 0 ? requestedClassCount : 0,
    classEntries.length,
  )
  const classSlots = Array.from({ length: plannedClassCount }, (_, index) => ({
    ...classEntries[index],
    module: classEntries[index]?.module ?? modules[modules.length - 1],
    classNumber: index + 1,
  }))
  const editorLessonId = lessonEditor?.lesson ? idOf(lessonEditor.lesson) : ''
  const classQuizzes = asArray(quizzes.data).filter(
    (quiz) => idOf(quiz.lessonId) === editorLessonId,
  )

  const saveLesson = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!lessonEditor) return
    const form = event.currentTarget
    const values = new FormData(form)
    const body = {
      title: values.get('title'),
      position: Number(values.get('position')),
      homeworkInstruction: values.get('homeworkInstruction') || undefined,
      expectedResult: values.get('expectedResult') || undefined,
      starterCode: values.get('starterCode') || undefined,
      codingLanguage: values.get('codingLanguage') || undefined,
    }
    const lessonId = lessonEditor.lesson ? idOf(lessonEditor.lesson) : null
    const savedLesson = await actions.execute(
      () => lessonId
        ? updateLesson({ lessonId, body }).unwrap()
        : createLesson({ moduleId: idOf(lessonEditor.module), body }).unwrap(),
      lessonId ? 'Class details saved' : 'Class created',
    )
    if (!savedLesson) return

    const savedLessonId = idOf(savedLesson)
    setLessonEditor({
      module: lessonEditor.module,
      lesson: savedLesson,
      classNumber: lessonEditor.classNumber,
    })
    const uploads = [
      { file: values.get('slidesFile'), kind: 'slides' },
      { file: values.get('expectedImageFile'), kind: 'expected-image' },
    ].filter(
      (upload): upload is { file: File; kind: string } =>
        upload.file instanceof File && upload.file.size > 0,
    )
    for (const upload of uploads) {
      const result = await actions.execute(
        () => uploadLessonAsset({ lessonId: savedLessonId, file: upload.file, kind: upload.kind }).unwrap(),
        upload.kind === 'slides' ? 'Slides uploaded' : 'Expected image uploaded',
      )
      if (!result) return
      const inputName = upload.kind === 'slides' ? 'slidesFile' : 'expectedImageFile'
      const fileInput = form.elements.namedItem(inputName)
      if (fileInput instanceof HTMLInputElement) {
        fileInput.value = ''
        // Tell the drop area the file is gone so it stops showing it.
        fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }
  }

  return (
    <div className="portal-curriculum">
      <h3>{valueText(course.title)} classes</h3>
      <QueryFeedback loading={curriculum.isLoading} error={curriculum.error} />
      {modules.length === 0 ? (
        curriculum.data !== undefined && <EmptyState>Preparing classes for this course…</EmptyState>
      ) : classSlots.length === 0 ? (
        <EmptyState>Set a class count to add class details to this course.</EmptyState>
      ) : (
        <div className="portal-teacher-class-grid">
          {classSlots.map(({ module, lesson, classNumber }) => (
            <article className="portal-teacher-class-slot" key={idOf(lesson) || `${idOf(module)}-${classNumber}`}>
              <button
                type="button"
                className="portal-teacher-class-card"
                onClick={() => module && setLessonEditor({ module, lesson, classNumber })}
                disabled={!module}
              >
                <span className="portal-parent-class-number">CLASS {String(classNumber).padStart(2, '0')}</span>
                <strong>{valueText(lesson?.title, `Class ${classNumber}`)}</strong>
                <span className="portal-teacher-class-action">{lesson ? 'Edit class details' : '＋ Add class details'}</span>
              </button>
              {lesson && (
                <details className="portal-class-resources">
                  <summary>Resources ({asArray(lesson.resources).length})</summary>
                  <div className="portal-class-resource-list">
                    {asArray(lesson.resources).map((resource) => (
                      <a key={idOf(resource)} href={safeHref(resource.url)} target="_blank" rel="noreferrer">
                        {valueText(resource.title)} ({valueText(resource.type)})
                      </a>
                    ))}
                    <form
                      className="portal-inline-form"
                      onSubmit={async (event) => {
                        event.preventDefault()
                        const form = event.currentTarget
                        const values = new FormData(form)
                        const result = await actions.execute(
                          () => addLessonResource({
                            lessonId: idOf(lesson),
                            body: {
                              title: values.get('resourceTitle'),
                              type: values.get('resourceType'),
                              url: values.get('resourceUrl'),
                            },
                          }).unwrap(),
                          'Resource added',
                        )
                        if (result) form.reset()
                      }}
                    >
                      <label>Resource title<input name="resourceTitle" required /></label>
                      <label>Type<select name="resourceType"><option>PDF</option><option>PPT</option><option>VIDEO</option><option>CODE</option><option>LINK</option></select></label>
                      <label>HTTPS URL<input name="resourceUrl" type="url" required /></label>
                      <button type="submit" disabled={actions.busy}>Add resource</button>
                    </form>
                  </div>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
      {lessonEditor && (
        <PortalDialog
          variant="wide"
          onClose={() => setLessonEditor(null)}
          labelId="class-editor-title"
        >
          <header className="portal-modal-header">
            <div>
              <span>{valueText(course.title)} · Class {lessonEditor.classNumber}</span>
              <h2 id="class-editor-title">{lessonEditor.lesson ? 'Edit class details' : 'Add class details'}</h2>
            </div>
            <button type="button" className="portal-button-secondary" onClick={() => setLessonEditor(null)}>Done</button>
          </header>
          <form className="portal-modal-form" onSubmit={(event) => void saveLesson(event)}>
            <label>Class name<input
              name="title"
              defaultValue={valueText(lessonEditor.lesson?.title, '')}
              placeholder="e.g. Introduction to HTML"
              minLength={2}
              maxLength={160}
              required
            /></label>
            <label>Position<input
              name="position"
              type="number"
              min="0"
              defaultValue={valueText(
                lessonEditor.lesson?.position,
                String(asArray(lessonEditor.module.lessons).length),
              )}
              required
            /></label>
            <label>Homework instruction<textarea
              name="homeworkInstruction"
              rows={4}
              defaultValue={valueText(lessonEditor.lesson?.homeworkInstruction, '')}
              placeholder="What should the learner do?"
            /></label>
            <label>Expected result<textarea
              name="expectedResult"
              rows={3}
              defaultValue={valueText(lessonEditor.lesson?.expectedResult, '')}
            /></label>
            <FileDropzone
              name="slidesFile"
              label="Slides"
              typeLabel="PDF or PowerPoint file"
              accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            />
            {asArray(lessonEditor.lesson?.resources)
              .filter((resource) => ['PDF', 'PPT', 'DOCUMENT'].includes(valueText(resource.type)))
              .map((resource) => (
                <a key={idOf(resource)} href={safeHref(resource.url)} target="_blank" rel="noreferrer">
                  Current slides: {valueText(resource.title)}
                </a>
              ))}
            <FileDropzone
              name="expectedImageFile"
              label="Expected result photo"
              typeLabel="JPG, PNG or WebP image"
              icon="image"
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            />
            {typeof lessonEditor.lesson?.expectedImageUrl === 'string' && (
              <a className="portal-expected-image-link" href={safeHref(lessonEditor.lesson.expectedImageUrl)} target="_blank" rel="noreferrer">
                <img
                  className="portal-expected-image"
                  src={safeHref(lessonEditor.lesson.expectedImageUrl, '')}
                  alt="Current expected result"
                />
              </a>
            )}
            <label>Starter code<textarea
              name="starterCode"
              rows={4}
              defaultValue={valueText(lessonEditor.lesson?.starterCode, '')}
            /></label>
            <label>Language<select
              name="codingLanguage"
              defaultValue={valueText(lessonEditor.lesson?.codingLanguage, '')}
            >
              <option value="">Not a coding task</option>
              <option value="html-css">HTML/CSS</option>
              <option value="javascript">JavaScript</option>
              <option value="python">Python</option>
            </select></label>
            <p className="portal-modal-hint">Save to make class details visible to enrolled learners.</p>
            <ActionFeedback error={actions.error} notice={actions.notice} />
            <div className="portal-modal-actions">
              <button type="submit" disabled={actions.busy}>{actions.busy ? 'Saving…' : 'Save class'}</button>
            </div>
          </form>
          {lessonEditor.lesson && (
            <div className="portal-class-activities">
              <section>
                <h3>Quizzes</h3>
                <QuizBuilder
                  busy={actions.busy}
                  onSubmit={async (quiz) => Boolean(await actions.execute(
                    () => createQuiz({
                      courseId,
                      lessonId: idOf(lessonEditor.lesson),
                      title: quiz.title,
                      questions: quiz.questions,
                    }).unwrap(),
                    `Quiz created with ${quiz.questions.length} question${quiz.questions.length === 1 ? '' : 's'}`,
                  ))}
                />
                <QueryFeedback loading={quizzes.isLoading} error={quizzes.error} />
                {classQuizzes.length === 0
                  ? <p className="portal-modal-hint">No quizzes for this class yet.</p>
                  : (
                    <div className="portal-list">
                      {classQuizzes.map((quiz) => {
                        const quizId = idOf(quiz)
                        const questionCount = asArray(quiz.questions).length
                        if (editingQuizId === quizId) {
                          return (
                            <article className="portal-list-item portal-list-item-column" key={quizId}>
                              <strong>Edit {valueText(quiz.title, 'quiz')}</strong>
                              <QuizBuilder
                                busy={actions.busy}
                                initial={quizDraftOf(quiz)}
                                onCancel={() => setEditingQuizId(null)}
                                onSubmit={async (draft) => {
                                  const saved = await actions.execute(
                                    () => updateQuiz({ quizId, body: { title: draft.title, questions: draft.questions } }).unwrap(),
                                    'Quiz saved',
                                  )
                                  if (saved) setEditingQuizId(null)
                                  return Boolean(saved)
                                }}
                              />
                            </article>
                          )
                        }
                        return (
                          <article className="portal-list-item portal-list-item-column" key={quizId}>
                            <div className="portal-list-item">
                              <div>
                                <strong>{valueText(quiz.title)}</strong>
                                <span>{questionCount} question{questionCount === 1 ? '' : 's'}</span>
                              </div>
                              {deletingQuizId !== quizId && (
                                <div className="portal-actions-row">
                                  <button
                                    type="button"
                                    className="portal-button-secondary"
                                    disabled={actions.busy}
                                    onClick={() => {
                                      setDeletingQuizId(null)
                                      setEditingQuizId(quizId)
                                    }}
                                  >
                                    Edit quiz
                                  </button>
                                  <button
                                    type="button"
                                    className="portal-button-danger"
                                    disabled={actions.busy}
                                    onClick={() => setDeletingQuizId(quizId)}
                                  >
                                    Delete quiz
                                  </button>
                                </div>
                              )}
                            </div>
                            {deletingQuizId === quizId && (
                              <div className="portal-list-item" role="group" aria-label={`Confirm deleting ${valueText(quiz.title, 'quiz')}`}>
                                <span>Delete “{valueText(quiz.title, 'this quiz')}”? Learners will no longer see it. Scores already given are kept.</span>
                                <div className="portal-actions-row">
                                  <button
                                    type="button"
                                    className="portal-button-secondary"
                                    disabled={actions.busy}
                                    onClick={() => setDeletingQuizId(null)}
                                  >
                                    Keep quiz
                                  </button>
                                  <button
                                    type="button"
                                    className="portal-button-danger"
                                    disabled={actions.busy}
                                    onClick={async () => {
                                      const deleted = await actions.execute(
                                        () => deleteQuiz(quizId).unwrap(),
                                        'Quiz deleted',
                                      )
                                      if (deleted) setDeletingQuizId(null)
                                    }}
                                  >
                                    {actions.busy ? 'Deleting…' : 'Delete quiz'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </article>
                        )
                      })}
                    </div>
                  )}
              </section>
            </div>
          )}
        </PortalDialog>
      )}
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </div>
  )
}
