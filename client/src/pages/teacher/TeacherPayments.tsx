import { useGetTeacherPaymentsQuery, useUpdatePaymentMutation } from '../../store/api'
import {
  ActionFeedback,
  EmptyState,
  Panel,
  QueryFeedback,
} from '../PortalShared'
import { ListSkeleton, StatsSkeleton } from '../../components/Skeleton'
import { useTeacherCurrency } from '../../lib/teacher-profile'
import {
  asArray,
  asObject,
  displayDate,
  displayMoney,
  idOf,
  usePortalActions,
  valueText,
} from '../portal-utils'

export function TeacherPayments({ accessToken }: { accessToken: string | null }) {
  const currency = useTeacherCurrency(accessToken)
  const actions = usePortalActions()
  const query = useGetTeacherPaymentsQuery(undefined, { skip: !accessToken })
  const [updatePayment] = useUpdatePaymentMutation()
  const data = asObject(query.data)
  const totals = asObject(data.totals)
  const history = asArray(data.history)
  return (
    <div className="portal-stack">
      <QueryFeedback loading={false} error={query.error} />
      {query.isLoading && (
        <>
          <StatsSkeleton count={3} />
          <Panel title="Per-class payments"><ListSkeleton rows={3} /></Panel>
        </>
      )}
      {query.data !== undefined && query.data !== null && (
        <>
          <section className="reference-stats">
            <article className="reference-stat"><span>Earned</span><strong>{displayMoney(totals.earnedCents, currency)}</strong></article>
            <article className="reference-stat"><span>Received</span><strong>{displayMoney(totals.receivedCents, currency)}</strong></article>
            <article className="reference-stat"><span>Unpaid classes</span><strong>{valueText(totals.unpaidCount, '0')}</strong></article>
          </section>
          <Panel title="Per-class payments">
            {history.length === 0 ? <EmptyState>Payments are created when a class is marked complete.</EmptyState> : (
              <div className="portal-list">
                {history.map((payment) => {
                  const child = asObject(payment.childId)
                  const course = asObject(payment.courseId)
                  return (
                    <article className="portal-list-item" key={idOf(payment)}>
                      <div>
                        <strong>{valueText(child.firstName)} {valueText(child.lastName, '')} · {valueText(course.title)}</strong>
                        <span>{displayDate(payment.createdAt)} · {valueText(payment.status)}</span>
                      </div>
                      <div className="portal-actions-row">
                        <strong>{displayMoney(payment.amountCents, currency)}</strong>
                        {payment.status === 'TO_RECEIVE' && (
                          <button type="button" disabled={actions.busy} onClick={() => void actions.execute(
                            () => updatePayment({ paymentId: idOf(payment), body: { status: 'RECEIVED' } }).unwrap(),
                            'Payment marked received',
                          )}>Mark received</button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </Panel>
          <ActionFeedback error={actions.error} notice={actions.notice} />
        </>
      )}
    </div>
  )
}
