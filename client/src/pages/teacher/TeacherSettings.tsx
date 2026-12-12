import { useState } from 'react'
import { getErrorMessage } from '../../lib/api-error'
import {
  useConnectGmailMutation,
  useDisconnectGmailMutation,
  useGetGmailStatusQuery,
  type GmailStatus,
} from '../../store/api'
import { ActionFeedback, Panel, QueryFeedback } from '../PortalShared'

/** What `?gmail=<result>` means after Google sends the teacher back. */
const GMAIL_RESULT_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'Gmail connected. Reminders, homework and fee emails now go from your address.' },
  mismatch: {
    ok: false,
    text: "That Google account isn't the one you sign in to Codecraft with. Pick your Codecraft email on Google's screen and try again.",
  },
  missing_scope: {
    ok: false,
    text: 'Google didn’t give permission to send email. Try again and leave “Send email on your behalf” ticked.',
  },
  denied: { ok: false, text: 'You cancelled on Google’s screen, so nothing changed.' },
  expired: { ok: false, text: 'That connection attempt expired. Try again.' },
  failed: { ok: false, text: 'Gmail couldn’t be connected. Try again in a minute.' },
}

function useGmailConnect() {
  const [connect, state] = useConnectGmailMutation()
  const [error, setError] = useState<string | null>(null)
  const start = async () => {
    setError(null)
    try {
      const { url } = await connect().unwrap()
      window.location.assign(url)
    } catch (caught) {
      setError(getErrorMessage(caught, 'Gmail couldn’t be connected. Try again.'))
    }
  }
  return { start, busy: state.isLoading, error }
}

/** Shown across the teacher portal when Google stopped accepting the stored Gmail access. */
export function GmailReconnectBanner({
  accessToken,
  onOpenSettings,
}: {
  accessToken: string | null
  onOpenSettings: () => void
}) {
  const query = useGetGmailStatusQuery(undefined, { skip: !accessToken })
  const { start, busy, error } = useGmailConnect()
  if (query.data?.status !== 'NEEDS_RECONNECT') return null
  return (
    <div className="portal-gmail-banner" role="alert">
      <p>
        <strong>Reconnect your Gmail.</strong> Google stopped accepting Codecraft’s access to{' '}
        {query.data.address}, so parent emails are going out from the Codecraft address for now
        (replies still reach you).
      </p>
      <div className="portal-actions-row">
        <button type="button" onClick={() => void start()} disabled={busy}>
          {busy ? 'Opening Google…' : 'Reconnect Gmail'}
        </button>
        <button type="button" className="portal-button-secondary" onClick={onOpenSettings}>
          Open settings
        </button>
      </div>
      {error && <p className="reference-request-error">{error}</p>}
    </div>
  )
}

function statusLine(status: GmailStatus): string {
  if (status.status === 'ACTIVE') {
    return `Parent emails are sent from ${status.address}.`
  }
  if (status.status === 'NEEDS_RECONNECT') {
    return `Google stopped accepting access to ${status.address}. Parent emails go from the Codecraft address until you reconnect.`
  }
  return 'Parent emails go from the Codecraft address, with replies sent to you.'
}

export function TeacherSettings({
  accessToken,
  email,
  gmailResult,
}: {
  accessToken: string | null
  email: string
  gmailResult?: string | null
}) {
  const query = useGetGmailStatusQuery(undefined, { skip: !accessToken })
  const { start, busy, error: connectError } = useGmailConnect()
  const [disconnect, disconnectState] = useDisconnectGmailMutation()
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const result = gmailResult ? GMAIL_RESULT_MESSAGES[gmailResult] : undefined
  const status = query.data

  const remove = async () => {
    setError(null)
    setNotice(null)
    try {
      await disconnect().unwrap()
      setNotice('Gmail disconnected. Parent emails will come from the Codecraft address.')
    } catch (caught) {
      setError(getErrorMessage(caught, 'Gmail couldn’t be disconnected. Try again.'))
    }
  }

  return (
    <div className="portal-stack">
      <Panel
        title="Email sending"
        description="Class reminders, homework notices and fee reminders to parents"
      >
        <QueryFeedback loading={query.isLoading} error={query.error} shape="form" />
        {result && (
          <ActionFeedback error={result.ok ? null : result.text} notice={result.ok ? result.text : null} />
        )}
        {status && !status.available && (
          <p>Sending from your own Gmail isn’t set up on this server yet. Parent emails go from the Codecraft address.</p>
        )}
        {status?.available && (
          <>
            <p>{statusLine(status)}</p>
            {status.status !== 'ACTIVE' && (
              <p className="portal-muted">
                Connect the Google account for <strong>{email}</strong>. Google will only let you connect that
                account, and Codecraft can only send email from it. It can’t read your inbox.
              </p>
            )}
            {status.status === 'ACTIVE' && status.bounceTracking && (
              <p className="portal-muted">Bounced emails are recorded so you can spot wrong parent addresses.</p>
            )}
            <div className="portal-actions-row">
              {status.status !== 'ACTIVE' && (
                <button type="button" onClick={() => void start()} disabled={busy}>
                  {busy ? 'Opening Google…' : status.status === 'NEEDS_RECONNECT' ? 'Reconnect Gmail' : 'Connect Gmail'}
                </button>
              )}
              {status.status !== 'NOT_CONNECTED' && (
                <button
                  type="button"
                  className="portal-button-secondary"
                  onClick={() => void remove()}
                  disabled={disconnectState.isLoading}
                >
                  {disconnectState.isLoading ? 'Disconnecting…' : 'Disconnect Gmail'}
                </button>
              )}
            </div>
          </>
        )}
        <ActionFeedback error={error ?? connectError} notice={notice} />
      </Panel>
    </div>
  )
}
