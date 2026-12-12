import { HttpError } from '../http-error';
import { isUuid } from '../uuid';
import { AuditAction, AuditCategory, AuditOutcome } from './audit-log.schema';
import { auditErrorMessage, sanitizeForAudit } from './audit-redact';
import { recordAuditEntry } from './audit-writer';

export type AuthAuditAction =
  | AuditAction.SIGNUP
  | AuditAction.LOGIN
  | AuditAction.LOGOUT
  | AuditAction.TOKEN_REFRESH
  | AuditAction.PASSWORD_CHANGE
  | AuditAction.PASSWORD_RESET_REQUEST
  | AuditAction.PASSWORD_RESET;

/** Who an auth event is about. Filled in as the operation learns more. */
export interface AuthAuditSubject {
  userId?: string;
  role?: string;
  email?: string;
  metadata?: Record<string, unknown>;
}

const failureReasons = new WeakMap<object, string>();

/** Tags an error with a machine-readable reason for the auth audit entry, and returns it. */
export function authFailure<T extends object>(reason: string, error: T): T {
  failureReasons.set(error, reason);
  return error;
}

function statusCodeOf(error: unknown): number | undefined {
  return error instanceof HttpError ? error.status : undefined;
}

/** Writes one AUTH audit entry. Never throws. Passwords and tokens are never passed in. */
export async function recordAuthEvent(
  action: AuthAuditAction,
  subject: AuthAuditSubject,
  result: { error?: unknown; reason?: string } = {},
): Promise<void> {
  const failed = result.error !== undefined || result.reason !== undefined;
  const reason =
    result.reason ??
    (result.error && typeof result.error === 'object'
      ? failureReasons.get(result.error)
      : undefined) ??
    (failed ? 'ERROR' : undefined);
  const userId =
    subject.userId && isUuid(subject.userId) ? subject.userId : undefined;
  await recordAuditEntry({
    category: AuditCategory.AUTH,
    action,
    outcome: failed ? AuditOutcome.FAILURE : AuditOutcome.SUCCESS,
    actorId: userId ?? null,
    actorRole: (subject.role ?? 'ANONYMOUS') as never,
    entity: 'User',
    entityId: userId,
    auth: {
      ...(subject.email ? { email: subject.email.slice(0, 320) } : {}),
      ...(reason ? { reason } : {}),
      ...(subject.metadata
        ? {
            metadata: sanitizeForAudit(subject.metadata) as Record<
              string,
              unknown
            >,
          }
        : {}),
    },
    ...(failed
      ? {
          error: {
            code: reason,
            ...(result.error !== undefined
              ? { message: auditErrorMessage(result.error) }
              : {}),
            ...(statusCodeOf(result.error) !== undefined
              ? { statusCode: statusCodeOf(result.error) }
              : {}),
          },
        }
      : {}),
  });
}

/**
 * Runs an auth operation and records its outcome. `subject` is shared with `work`, so the
 * operation can fill in the user id and role once it knows them; tag failures with `authFailure`.
 */
export async function withAuthAudit<T>(
  action: AuthAuditAction,
  subject: AuthAuditSubject,
  work: () => Promise<T>,
): Promise<T> {
  let result: T;
  try {
    result = await work();
  } catch (error) {
    await recordAuthEvent(action, subject, { error });
    throw error;
  }
  await recordAuthEvent(action, subject);
  return result;
}
