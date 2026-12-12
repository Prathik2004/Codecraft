import { useEvaluateSubmissionMutation, useGetReviewWorkQuery } from '../../store/api'
import {
  ActionFeedback,
  EmptyState,
  Panel,
  QueryFeedback,
} from '../PortalShared'
import {
  asArray,
  asObject,
  displayDate,
  idOf,
  usePortalActions,
  valueText,
} from '../portal-utils'

export function TeacherReview({ accessToken }: { accessToken: string | null }) {
  const actions = usePortalActions()
  const query = useGetReviewWorkQuery(undefined, { skip: !accessToken })
  const [evaluateSubmission] = useEvaluateSubmissionMutation()
  return (
    <Panel title="Review work" description="Score submitted assignments and send feedback to the parent.">
      <QueryFeedback loading={query.isLoading} error={query.error} />
      {query.data !== undefined && asArray(query.data).length === 0 && <EmptyState>No submissions are waiting for review.</EmptyState>}
      <div className="portal-list">
        {asArray(query.data).map((item) => {
          const child = asObject(item.childId)
          const assignment = asObject(item.assignmentId)
          return (
            <article className="portal-list-item portal-list-item-column" key={idOf(item)}>
              <div><strong>{valueText(assignment.title)} · {valueText(child.firstName)} {valueText(child.lastName, '')}</strong><span>{displayDate(item.submittedAt)}</span></div>
              <blockquote>{valueText(item.answer)}</blockquote>
              <form
                className="portal-inline-form"
                onSubmit={async (event) => {
                  event.preventDefault()
                  const form = event.currentTarget
                  const values = new FormData(form)
                  const result = await actions.execute(
                    () => evaluateSubmission({
                      submissionId: idOf(item),
                      body: {
                        score: Number(values.get('score')),
                        feedback: values.get('feedback'),
                      },
                    }).unwrap(),
                    'Submission evaluated',
                  )
                  if (result) form.reset()
                }}
              >
                <label>Score<input name="score" type="number" min="0" max={valueText(assignment.maxScore, '100')} required /></label>
                <label>Feedback<textarea name="feedback" rows={2} maxLength={8000} required /></label>
                <button type="submit" disabled={actions.busy}>Save review</button>
              </form>
            </article>
          )
        })}
      </div>
      <ActionFeedback error={actions.error} notice={actions.notice} />
    </Panel>
  )
}
