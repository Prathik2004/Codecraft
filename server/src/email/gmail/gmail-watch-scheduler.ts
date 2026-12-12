import { auditErrorMessage } from '../../common/audit/audit-redact';
import { gmailPushConfig } from './gmail-config';
import { gmailConnections } from './gmail-connection.service';

const RENEW_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Gmail push watches expire after 7 days. This renews the ones ending within two days, shortly
 * after start and then every 6 hours. Does nothing when GMAIL_PUBSUB_TOPIC is not configured.
 */
export function startGmailWatchScheduler(service = gmailConnections): {
  stop(): void;
} {
  if (!gmailPushConfig()) return { stop: () => undefined };
  const tick = () =>
    void service
      .renewWatches()
      .then((summary) => {
        if (summary.renewed || summary.failed) {
          console.info('Gmail watches renewed', summary);
        }
      })
      .catch((error: unknown) =>
        console.error('Gmail watch renewal failed', {
          message: auditErrorMessage(error),
        }),
      );
  const first = setTimeout(tick, 60_000);
  const timer = setInterval(tick, RENEW_EVERY_MS);
  first.unref();
  timer.unref();
  return {
    stop: () => {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}
