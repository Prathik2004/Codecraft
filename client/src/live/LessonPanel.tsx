import { ExternalLink, FileText, Presentation, X } from 'lucide-react'
import { useState } from 'react'
import { getErrorMessage } from '../lib/api-error'
import { safeHref } from '../pages/portal-utils'
import { useGetLiveLessonQuery, type LiveLessonResource } from '../store/api'
import type { Presented } from './live-types'

interface Props {
  classId: string
  isTeacher: boolean
  presented: Presented
  onPresent: (value: Presented) => void
}

/** Files a browser can show inline. PowerPoint and Word files are offered as downloads instead. */
function canPreview(resource: LiveLessonResource) {
  const type = resource.contentType ?? ''
  return resource.type === 'PDF' || type === 'application/pdf' || type.startsWith('image/') || type.startsWith('video/') || resource.type === 'VIDEO'
}

function ResourceViewer({ resource }: { resource: LiveLessonResource }) {
  // Only http(s) links from saved data reach src/href (no javascript: or data: URLs).
  const url = safeHref(resource.url, '')
  if (!url) return <p className="live-muted">This file has no link.</p>
  const type = resource.contentType ?? ''
  if (type.startsWith('image/')) return <img className="live-lesson-image" src={url} alt={resource.title} />
  if (type.startsWith('video/')) return <video className="live-lesson-frame" src={url} controls />
  if (canPreview(resource)) return <iframe className="live-lesson-frame" src={url} title={resource.title} />
  return (
    <div className="live-lesson-fallback">
      <p>{resource.title} can’t be shown inside the class room.</p>
      <a className="live-button" href={url} target="_blank" rel="noreferrer">
        <ExternalLink size={16} /> Open in a new tab
      </a>
    </div>
  )
}

/**
 * The lesson next to the video: objectives, slides, PDFs and links, crisp instead of a blurry screen
 * share. When the teacher shows a file, it opens for the student too.
 */
export function LessonPanel({ classId, isTeacher, presented, onPresent }: Props) {
  const [chosenLesson, setChosenLesson] = useState<string | undefined>(undefined)
  const [localResource, setLocalResource] = useState<string | null>(null)
  const lessonId = isTeacher ? chosenLesson : presented.lessonId ?? undefined
  const lesson = useGetLiveLessonQuery({ classId, lessonId })
  const data = lesson.data?.lesson ?? null

  const openResourceId = isTeacher ? localResource ?? presented.resourceId : presented.resourceId ?? localResource
  const openResource = data?.resources.find((resource) => resource.id === openResourceId) ?? null

  if (lesson.isLoading) return <div className="live-lesson"><p className="live-muted">Loading the lesson…</p></div>
  if (lesson.error) return <div className="live-lesson"><p className="live-error">{getErrorMessage(lesson.error, 'The lesson could not be loaded.')}</p></div>

  return (
    <div className="live-lesson">
      <header className="live-lesson-header">
        {isTeacher && lesson.data && lesson.data.lessons.length > 0 ? (
          <label className="live-field-inline">
            Lesson
            <select
              value={chosenLesson ?? data?.id ?? ''}
              onChange={(event) => {
                setChosenLesson(event.target.value || undefined)
                setLocalResource(null)
              }}
            >
              {!data && <option value="">Choose a lesson</option>}
              {lesson.data.lessons.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}{item.id === lesson.data?.classLessonId ? ' (this class)' : ''}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <strong>{data?.title ?? 'Lesson'}</strong>
        )}
        {isTeacher && presented.resourceId && (
          <button type="button" className="live-tool-button" onClick={() => onPresent({ lessonId: data?.id ?? null, resourceId: null })}>
            <X size={14} /> Stop showing
          </button>
        )}
      </header>

      {!data ? (
        <p className="live-muted">{isTeacher ? 'This class has no lesson linked yet. Pick one above.' : 'Your teacher hasn’t opened a lesson yet.'}</p>
      ) : openResource ? (
        <div className="live-lesson-open">
          <div className="live-lesson-open-bar">
            <button type="button" className="live-link" onClick={() => {
              setLocalResource(null)
              if (isTeacher && presented.resourceId) onPresent({ lessonId: data.id, resourceId: null })
            }}>← All materials</button>
            <span>{openResource.title}</span>
            {isTeacher && presented.resourceId !== openResource.id && (
              <button type="button" className="live-tool-button" onClick={() => onPresent({ lessonId: data.id, resourceId: openResource.id })}>
                <Presentation size={14} /> Show to student
              </button>
            )}
            {!isTeacher && presented.resourceId === openResource.id && <span className="live-chip">Your teacher is showing this</span>}
          </div>
          <ResourceViewer resource={openResource} />
        </div>
      ) : (
        <div className="live-lesson-body">
          <h2>{data.title}</h2>
          {data.objectives.length > 0 && (
            <>
              <h3>Today you will</h3>
              <ul>{data.objectives.map((objective) => <li key={objective}>{objective}</li>)}</ul>
            </>
          )}
          {data.resources.length > 0 ? (
            <>
              <h3>Materials</h3>
              <ul className="live-lesson-resources">
                {data.resources.map((resource) => (
                  <li key={resource.id}>
                    <button type="button" className="live-lesson-resource" onClick={() => setLocalResource(resource.id)}>
                      <FileText size={16} /> <span>{resource.title}</span> <small>{resource.type}</small>
                    </button>
                    {isTeacher && (
                      <button type="button" className="live-tool-button" onClick={() => {
                        setLocalResource(resource.id)
                        onPresent({ lessonId: data.id, resourceId: resource.id })
                      }}>
                        <Presentation size={14} /> Show
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="live-muted">No slides or files for this lesson yet.</p>
          )}
          {data.expectedResult && (
            <>
              <h3>Goal</h3>
              <pre className="live-lesson-goal">{data.expectedResult}</pre>
            </>
          )}
          {data.expectedImageUrl && <img className="live-lesson-image" src={safeHref(data.expectedImageUrl, '')} alt="What the finished result should look like" />}
        </div>
      )}
    </div>
  )
}
