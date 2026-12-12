import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import {
  AuditAction,
  AuditCategory,
  AuditOutcome,
} from '../../common/audit/audit-log.schema';
import { auditErrorMessage } from '../../common/audit/audit-redact';
import { recordAuditEntry } from '../../common/audit/audit-writer';
import { BadRequestException } from '../../common/http-error';
import { GmailMailboxModel, UserModel } from '../../db/models';
import { UserRole } from '../../users/schemas/user.schema';
import {
  codecraftMailboxConfig,
  GMAIL_METADATA_SCOPE,
  GMAIL_SEND_SCOPE,
  gmailPushConfig,
  googleOAuthConfig,
  teacherScopes,
} from './gmail-config';
import { GmailMailboxStatus } from './gmail-mailbox.schema';
import {
  buildAuthUrl,
  exchangeCode,
  GoogleApiError,
  revokeToken,
  stopWatch,
  verifyOAuthIdToken,
  watchInbox,
} from './google-api';
import { decryptToken, encryptToken, tokenEncryptionKey } from './token-crypto';

const STATE_AUDIENCE = 'gmail-connect';
const STATE_TTL = '10m';
/** Watches last 7 days; renew any that end within this window. */
const WATCH_RENEW_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

/** What the OAuth callback tells the teacher, as `?gmail=<result>` on the portal URL. */
export type ConnectResult =
  'connected' | 'mismatch' | 'missing_scope' | 'denied' | 'expired' | 'failed';

export type TeacherMailboxLookup =
  | { ok: true; address: string; refreshToken: string }
  | {
      ok: false;
      reason: 'TEACHER_GMAIL_NOT_CONNECTED' | 'TEACHER_GMAIL_NEEDS_RECONNECT';
    };

export interface GmailConnectionStatus {
  /** False when the server has no Google OAuth client configured, so the button is hidden. */
  available: boolean;
  status: 'NOT_CONNECTED' | GmailMailboxStatus;
  address?: string;
  connectedAt?: string;
  /** Whether bounces for this teacher's emails are tracked. */
  bounceTracking: boolean;
  lastError?: string;
}

function stateSecret(): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not set');
  return secret;
}

function sameEmail(a: string | undefined, b: string | undefined): boolean {
  return Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
}

async function auditConnection(
  teacherId: string,
  action: AuditAction,
  outcome: AuditOutcome,
  details: {
    email?: string;
    reason?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await recordAuditEntry({
    category: AuditCategory.AUTH,
    action,
    outcome,
    actorId: teacherId,
    actorRole: UserRole.TEACHER,
    entity: 'GmailMailbox',
    entityId: teacherId,
    auth: details,
    ...(outcome === AuditOutcome.FAILURE && details.reason
      ? { error: { code: details.reason } }
      : {}),
  });
}

/**
 * Connects teachers' Gmail accounts (OAuth, gmail.send scope), stores their refresh tokens
 * encrypted, and keeps Gmail push watches alive for bounce tracking.
 */
export class GmailConnectionService {
  /** Builds the Google consent URL for the signed-in teacher. Google is told to pre-select their login email. */
  createConnectUrl(teacher: { id: string; email: string }): string {
    if (!googleOAuthConfig()) {
      throw new BadRequestException(
        'Gmail sending is not set up on this server yet.',
      );
    }
    tokenEncryptionKey(); // Fail now, not after the teacher has consented.
    const state = jwt.sign(
      { nonce: randomBytes(12).toString('base64url') },
      stateSecret(),
      {
        subject: teacher.id,
        audience: STATE_AUDIENCE,
        expiresIn: STATE_TTL,
        algorithm: 'HS256',
      },
    );
    return buildAuthUrl({
      scopes: teacherScopes(),
      state,
      loginHint: teacher.email,
    });
  }

  /**
   * Handles Google's redirect. The Google account must be the same address the teacher signs in to
   * Codecraft with; any other account is refused and its token revoked straight away.
   */
  async completeConnect(query: {
    code?: unknown;
    state?: unknown;
    error?: unknown;
  }): Promise<ConnectResult> {
    let teacherId: string;
    try {
      const claims = jwt.verify(
        typeof query.state === 'string' ? query.state : '',
        stateSecret(),
        {
          audience: STATE_AUDIENCE,
          algorithms: ['HS256'],
        },
      );
      if (typeof claims === 'string' || typeof claims.sub !== 'string') {
        return 'expired';
      }
      teacherId = claims.sub;
    } catch {
      return 'expired';
    }
    if (typeof query.error === 'string') {
      await auditConnection(
        teacherId,
        AuditAction.GMAIL_CONNECT,
        AuditOutcome.FAILURE,
        {
          reason: 'CONSENT_DENIED',
          metadata: { googleError: query.error.slice(0, 100) },
        },
      );
      return 'denied';
    }
    if (typeof query.code !== 'string' || !query.code) return 'failed';

    const teacher = await UserModel.findById(teacherId)
      .select('email role isActive')
      .lean()
      .exec();
    if (!teacher?.isActive || teacher.role !== UserRole.TEACHER)
      return 'failed';

    let exchange: Awaited<ReturnType<typeof exchangeCode>>;
    let googleEmail: string | undefined;
    try {
      exchange = await exchangeCode(query.code);
      if (!exchange.idToken)
        throw new Error('Google did not return an ID token');
      const claims = await verifyOAuthIdToken(exchange.idToken);
      googleEmail = claims.email_verified
        ? claims.email?.toLowerCase()
        : undefined;
    } catch (error) {
      await auditConnection(
        teacherId,
        AuditAction.GMAIL_CONNECT,
        AuditOutcome.FAILURE,
        {
          email: teacher.email,
          reason: 'TOKEN_EXCHANGE_FAILED',
          metadata: { message: auditErrorMessage(error) },
        },
      );
      return 'failed';
    }

    const revokeGrant = () =>
      revokeToken(exchange.refreshToken ?? exchange.accessToken).catch(
        () => undefined,
      );

    if (!sameEmail(googleEmail, teacher.email)) {
      await revokeGrant();
      await auditConnection(
        teacherId,
        AuditAction.GMAIL_CONNECT,
        AuditOutcome.FAILURE,
        {
          email: teacher.email,
          reason: 'ACCOUNT_MISMATCH',
          metadata: { googleAccount: googleEmail ?? 'unverified' },
        },
      );
      return 'mismatch';
    }
    // Google's consent screen lets people untick individual scopes.
    if (!exchange.scopes.includes(GMAIL_SEND_SCOPE) || !exchange.refreshToken) {
      await revokeGrant();
      await auditConnection(
        teacherId,
        AuditAction.GMAIL_CONNECT,
        AuditOutcome.FAILURE,
        {
          email: teacher.email,
          reason: exchange.refreshToken
            ? 'SEND_SCOPE_NOT_GRANTED'
            : 'NO_REFRESH_TOKEN',
          metadata: { scopes: exchange.scopes },
        },
      );
      return 'missing_scope';
    }

    const address = googleEmail as string;
    // A teacher has one mailbox; drop any row left from an earlier login email.
    await GmailMailboxModel.updateMany(
      { teacherId, address: { $ne: address } },
      { $unset: { teacherId: 1, refreshTokenCipher: 1 } },
    ).exec();
    await GmailMailboxModel.findOneAndUpdate(
      { address },
      {
        $set: {
          teacherId,
          refreshTokenCipher: encryptToken(exchange.refreshToken),
          scopes: exchange.scopes,
          status: GmailMailboxStatus.ACTIVE,
          connectedAt: new Date(),
        },
        $unset: { lastError: 1 },
      },
      { upsert: true, setDefaultsOnInsert: true },
    ).exec();
    await auditConnection(
      teacherId,
      AuditAction.GMAIL_CONNECT,
      AuditOutcome.SUCCESS,
      {
        email: address,
        metadata: { scopes: exchange.scopes },
      },
    );
    if (exchange.scopes.includes(GMAIL_METADATA_SCOPE)) {
      await this.ensureWatch(address, exchange.refreshToken).catch(
        (error: unknown) =>
          console.error('Gmail watch failed after connect', {
            message: auditErrorMessage(error),
          }),
      );
    }
    return 'connected';
  }

  async getStatus(teacherId: string): Promise<GmailConnectionStatus> {
    const available = Boolean(googleOAuthConfig());
    const mailbox = await GmailMailboxModel.findOne({ teacherId })
      .select('address status scopes connectedAt lastError')
      .lean()
      .exec();
    if (!mailbox) {
      return { available, status: 'NOT_CONNECTED', bounceTracking: false };
    }
    return {
      available,
      status: mailbox.status,
      address: mailbox.address,
      connectedAt: mailbox.connectedAt?.toISOString(),
      bounceTracking:
        Boolean(gmailPushConfig()) &&
        mailbox.scopes.includes(GMAIL_METADATA_SCOPE),
      ...(mailbox.status === GmailMailboxStatus.NEEDS_RECONNECT &&
      mailbox.lastError?.message
        ? { lastError: mailbox.lastError.message }
        : {}),
    };
  }

  /** Stops the watch, revokes the token at Google and forgets it. */
  async disconnect(teacherId: string): Promise<{ success: true }> {
    const mailbox = await GmailMailboxModel.findOne({ teacherId })
      .select('+refreshTokenCipher address scopes')
      .lean()
      .exec();
    if (!mailbox) return { success: true };
    if (mailbox.refreshTokenCipher) {
      const token = decryptToken(mailbox.refreshTokenCipher);
      if (mailbox.scopes.includes(GMAIL_METADATA_SCOPE)) {
        await stopWatch(token).catch(() => undefined);
      }
      await revokeToken(token).catch((error: unknown) =>
        console.error('Gmail token revoke failed', {
          message: auditErrorMessage(error),
        }),
      );
    }
    if (mailbox.address === codecraftMailboxConfig()?.address) {
      // The Codecraft account's row also holds its own push cursor; keep that part.
      await GmailMailboxModel.updateOne(
        { _id: mailbox._id },
        { $unset: { teacherId: 1, refreshTokenCipher: 1, connectedAt: 1 } },
      ).exec();
    } else {
      await GmailMailboxModel.deleteOne({ _id: mailbox._id }).exec();
    }
    await auditConnection(
      teacherId,
      AuditAction.GMAIL_DISCONNECT,
      AuditOutcome.SUCCESS,
      {
        email: mailbox.address,
      },
    );
    return { success: true };
  }

  /** The teacher's sending mailbox, or why it can't be used. */
  async teacherMailbox(teacherId: string): Promise<TeacherMailboxLookup> {
    const mailbox = await GmailMailboxModel.findOne({ teacherId })
      .select('+refreshTokenCipher address status')
      .lean()
      .exec();
    if (!mailbox?.refreshTokenCipher) {
      return { ok: false, reason: 'TEACHER_GMAIL_NOT_CONNECTED' };
    }
    if (mailbox.status !== GmailMailboxStatus.ACTIVE) {
      return { ok: false, reason: 'TEACHER_GMAIL_NEEDS_RECONNECT' };
    }
    return {
      ok: true,
      address: mailbox.address,
      refreshToken: decryptToken(mailbox.refreshTokenCipher),
    };
  }

  /** Records that Google refused the teacher's token, so the portal shows the reconnect banner. */
  async markNeedsReconnect(
    teacherId: string,
    error: GoogleApiError,
  ): Promise<void> {
    const result = await GmailMailboxModel.updateOne(
      { teacherId, status: GmailMailboxStatus.ACTIVE },
      {
        $set: {
          status: GmailMailboxStatus.NEEDS_RECONNECT,
          lastError: {
            code: error.reason ?? String(error.status),
            message:
              'Google stopped accepting Codecraft’s access to this Gmail account.',
            at: new Date(),
          },
        },
      },
    ).exec();
    if (result.modifiedCount) {
      await auditConnection(
        teacherId,
        AuditAction.GMAIL_RECONNECT_REQUIRED,
        AuditOutcome.FAILURE,
        {
          reason: error.reason ?? 'AUTH_FAILED',
          metadata: { status: error.status },
        },
      );
    }
  }

  /**
   * Starts or renews the Gmail push watch for one mailbox. The first watch sets the history cursor,
   * so only mail that arrives afterwards is examined.
   */
  async ensureWatch(address: string, refreshToken: string): Promise<void> {
    const push = gmailPushConfig();
    if (!push) return;
    const watch = await watchInbox(refreshToken, push.topicName);
    const expiresAt = new Date(Number(watch.expiration));
    await GmailMailboxModel.updateOne(
      { address },
      { $set: { watchExpiresAt: expiresAt }, $setOnInsert: { scopes: [] } },
      { upsert: true },
    ).exec();
    await GmailMailboxModel.updateOne(
      { address, historyId: { $exists: false } },
      { $set: { historyId: String(watch.historyId) } },
    ).exec();
  }

  /** Renews watches that end soon: the Codecraft account's, and each teacher who granted the metadata scope. */
  async renewWatches(
    now = new Date(),
  ): Promise<{ renewed: number; failed: number }> {
    if (!gmailPushConfig()) return { renewed: 0, failed: 0 };
    let renewed = 0;
    let failed = 0;
    const renewBefore = new Date(now.getTime() + WATCH_RENEW_WINDOW_MS);

    const codecraft = codecraftMailboxConfig();
    if (codecraft) {
      const row = await GmailMailboxModel.findOne({
        address: codecraft.address,
      })
        .select('watchExpiresAt')
        .lean()
        .exec();
      if (!row?.watchExpiresAt || row.watchExpiresAt < renewBefore) {
        try {
          await this.ensureWatch(codecraft.address, codecraft.refreshToken);
          renewed += 1;
        } catch (error) {
          failed += 1;
          console.error('Codecraft Gmail watch failed', {
            message: auditErrorMessage(error),
          });
        }
      }
    }

    const teachers = await GmailMailboxModel.find({
      teacherId: { $type: 'string' },
      status: GmailMailboxStatus.ACTIVE,
      scopes: GMAIL_METADATA_SCOPE,
      $or: [
        { watchExpiresAt: { $exists: false } },
        { watchExpiresAt: { $lt: renewBefore } },
      ],
    })
      .select('+refreshTokenCipher address teacherId')
      .limit(500)
      .lean()
      .exec();
    for (const mailbox of teachers) {
      if (!mailbox.refreshTokenCipher || !mailbox.teacherId) continue;
      try {
        await this.ensureWatch(
          mailbox.address,
          decryptToken(mailbox.refreshTokenCipher),
        );
        renewed += 1;
      } catch (error) {
        failed += 1;
        if (error instanceof GoogleApiError && error.isAuthFailure) {
          await this.markNeedsReconnect(mailbox.teacherId, error);
        }
      }
    }
    return { renewed, failed };
  }
}

export const gmailConnections = new GmailConnectionService();
