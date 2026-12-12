import {
  AuditAction,
  AuditCategory,
  AuditOutcome,
  type AuditLog,
} from '../../common/audit/audit-log.schema';
import { auditErrorMessage } from '../../common/audit/audit-redact';
import { recordAuditEntry } from '../../common/audit/audit-writer';
import { AuditLogModel, GmailMailboxModel } from '../../db/models';
import {
  codecraftMailboxConfig,
  GMAIL_METADATA_SCOPE,
  gmailPushConfig,
} from './gmail-config';
import { GmailMailboxStatus } from './gmail-mailbox.schema';
import {
  getMessageHeaders,
  GoogleApiError,
  listInboxHistory,
  verifyGoogleIdToken,
  type MessageMetadata,
} from './google-api';
import { decryptToken } from './token-crypto';

/** Most history pages and messages read for one notification, so a flood can't stall the server. */
const MAX_HISTORY_PAGES = 5;
const MAX_MESSAGES = 100;
const HEADER_CONCURRENCY = 5;
/** A bounce without a thread match is paired with the latest email to that address in this window. */
const RECIPIENT_MATCH_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const BOUNCE_SENDER = /(^|[<\s])(mailer-daemon|postmaster)@/i;

export interface PushNotification {
  emailAddress: string;
  historyId: string;
}

/**
 * Checks the `Authorization: Bearer <JWT>` that Pub/Sub attaches to authenticated push requests:
 * Google's signature, our audience, and the service account the subscription pushes as.
 */
export async function verifyPushRequest(
  authorization: string | undefined,
): Promise<boolean> {
  const push = gmailPushConfig();
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!push || !token) return false;
  try {
    const claims = await verifyGoogleIdToken(token, push.audience);
    return (
      claims.email_verified === true &&
      claims.email?.toLowerCase() === push.serviceAccountEmail
    );
  } catch {
    return false;
  }
}

/** Decodes a Pub/Sub push body. Returns null for anything that isn't a Gmail notification. */
export function parsePushBody(body: unknown): PushNotification | null {
  const data = (body as { message?: { data?: unknown } } | null)?.message?.data;
  if (typeof data !== 'string' || data.length > 10_000) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) as {
      emailAddress?: unknown;
      historyId?: unknown;
    };
    const historyId =
      typeof parsed.historyId === 'string' ||
      typeof parsed.historyId === 'number'
        ? String(parsed.historyId)
        : '';
    if (
      typeof parsed.emailAddress !== 'string' ||
      !/^\d{1,20}$/.test(historyId)
    ) {
      return null;
    }
    return {
      emailAddress: parsed.emailAddress.trim().toLowerCase(),
      historyId,
    };
  } catch {
    return null;
  }
}

function isNewer(candidate: string, than: string): boolean {
  return BigInt(candidate) > BigInt(than);
}

async function mapLimited<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += limit) {
    results.push(
      ...(await Promise.all(items.slice(start, start + limit).map(run))),
    );
  }
  return results;
}

type SentEmail = Pick<AuditLog, 'email' | 'occurredAt'>;

/**
 * Turns Gmail push notifications into EMAIL_BOUNCE audit entries. Each mailbox has a history cursor;
 * a notification reads what was added to the inbox since then, keeps only delivery failure notices
 * from mailer-daemon/postmaster, and pairs each with the email it is about.
 */
export class GmailPushService {
  async handle(notification: PushNotification): Promise<{ bounces: number }> {
    const mailbox = await this.mailboxFor(notification.emailAddress);
    if (!mailbox) return { bounces: 0 };
    const { row, refreshToken, address } = mailbox;

    if (!row.historyId) {
      await GmailMailboxModel.updateOne(
        { _id: row._id, historyId: { $exists: false } },
        { $set: { historyId: notification.historyId } },
      ).exec();
      return { bounces: 0 };
    }
    if (!isNewer(notification.historyId, row.historyId)) return { bounces: 0 };

    const added = new Map<string, string>();
    let latest = row.historyId;
    try {
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
        const result = await listInboxHistory(
          refreshToken,
          row.historyId,
          pageToken,
        );
        latest = result.historyId ?? latest;
        for (const entry of result.history ?? []) {
          for (const { message } of entry.messagesAdded ?? []) {
            if (added.size < MAX_MESSAGES)
              added.set(message.id, message.threadId);
          }
        }
        pageToken = result.nextPageToken;
        if (!pageToken || added.size >= MAX_MESSAGES) break;
      }
    } catch (error) {
      // Gmail keeps about a week of history; past that, restart from this notification.
      if (error instanceof GoogleApiError && error.status === 404) {
        await this.advanceCursor(
          row._id,
          row.historyId,
          notification.historyId,
        );
        return { bounces: 0 };
      }
      throw error;
    }

    const metadata = await mapLimited(
      [...added.keys()],
      HEADER_CONCURRENCY,
      (id) =>
        getMessageHeaders(refreshToken, id, [
          'From',
          'Subject',
          'X-Failed-Recipients',
        ]).catch((error: unknown) => {
          if (error instanceof GoogleApiError && error.status === 404)
            return null;
          throw error;
        }),
    );
    const bounces = metadata.filter(
      (message): message is MessageMetadata =>
        message !== null && BOUNCE_SENDER.test(message.headers.from ?? ''),
    );

    // Only one concurrent handler wins the cursor move, so each bounce is recorded once.
    if (!(await this.advanceCursor(row._id, row.historyId, latest))) {
      return { bounces: 0 };
    }
    if (bounces.length) await this.recordBounces(address, bounces);
    return { bounces: bounces.length };
  }

  private async mailboxFor(address: string) {
    const row = await GmailMailboxModel.findOne({ address })
      .select('+refreshTokenCipher')
      .lean()
      .exec();
    const codecraft = codecraftMailboxConfig();
    if (codecraft && address === codecraft.address) {
      if (!row) {
        await GmailMailboxModel.updateOne(
          { address },
          { $setOnInsert: { scopes: [] } },
          { upsert: true },
        ).exec();
        const created = await GmailMailboxModel.findOne({ address })
          .lean()
          .exec();
        return created
          ? { row: created, refreshToken: codecraft.refreshToken, address }
          : null;
      }
      return { row, refreshToken: codecraft.refreshToken, address };
    }
    if (
      !row?.refreshTokenCipher ||
      row.status !== GmailMailboxStatus.ACTIVE ||
      !row.scopes.includes(GMAIL_METADATA_SCOPE)
    ) {
      return null;
    }
    return { row, refreshToken: decryptToken(row.refreshTokenCipher), address };
  }

  private async advanceCursor(
    id: string,
    from: string,
    to: string,
  ): Promise<boolean> {
    const result = await GmailMailboxModel.updateOne(
      { _id: id, historyId: from },
      { $set: { historyId: to } },
    ).exec();
    return result.modifiedCount === 1 || from === to;
  }

  private async recordBounces(
    address: string,
    bounces: MessageMetadata[],
  ): Promise<void> {
    const failedRecipients = (bounce: MessageMetadata) =>
      (bounce.headers['x-failed-recipients'] ?? '')
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
    const threadIds = [...new Set(bounces.map((bounce) => bounce.threadId))];
    const recipients = [...new Set(bounces.flatMap(failedRecipients))];
    const sent = (await AuditLogModel.find({
      action: AuditAction.EMAIL_SEND,
      outcome: AuditOutcome.SUCCESS,
      'email.from': address,
      $or: [
        { 'email.threadId': { $in: threadIds } },
        ...(recipients.length
          ? [
              {
                'email.to': { $in: recipients },
                occurredAt: {
                  $gte: new Date(Date.now() - RECIPIENT_MATCH_WINDOW_MS),
                },
              },
            ]
          : []),
      ],
    })
      .select('email occurredAt')
      .sort({ occurredAt: -1 })
      .limit(500)
      .lean()
      .exec()) as SentEmail[];

    for (const bounce of bounces) {
      const failed = failedRecipients(bounce);
      const original =
        sent.find((entry) => entry.email?.threadId === bounce.threadId) ??
        sent.find((entry) =>
          failed.includes(entry.email?.to?.toLowerCase() ?? ''),
        );
      const email = original?.email;
      await recordAuditEntry({
        category: AuditCategory.EMAIL,
        action: AuditAction.EMAIL_BOUNCE,
        outcome: AuditOutcome.FAILURE,
        actorId: null,
        actorRole: 'SYSTEM',
        entity: 'Email',
        entityId: email?.messageId ?? bounce.id,
        email: {
          provider: 'gmail',
          template: email?.template ?? 'unknown',
          to: failed[0] ?? email?.to ?? 'unknown',
          ...(email?.toName ? { toName: email.toName } : {}),
          from: address,
          ...(email?.subject ? { subject: email.subject } : {}),
          ...(email?.messageId ? { messageId: email.messageId } : {}),
          threadId: bounce.threadId,
          ...(email?.sentVia ? { sentVia: email.sentVia } : {}),
          bounceMessageId: bounce.id,
          metadata: {
            matchedOriginal: Boolean(original),
            failedRecipients: failed,
          },
        },
        error: {
          code: 'EMAIL_BOUNCED',
          message: (bounce.headers.subject ?? 'Delivery failure notice').slice(
            0,
            300,
          ),
        },
      });
    }
  }
}

export const gmailPush = new GmailPushService();

/** Logs a push-processing failure without leaking tokens. */
export function logPushFailure(error: unknown): void {
  console.error('Gmail push notification failed', {
    message: auditErrorMessage(error),
  });
}
