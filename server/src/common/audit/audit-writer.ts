import mongoose, { type ClientSession, type Connection } from 'mongoose';
import { isUuid, newId } from '../uuid';
import { auditContext } from './audit-context';
import type { AuditLog } from './audit-log.schema';

export const AUDIT_COLLECTION = 'audit_logs';

export type AuditEntryInput = Omit<
  AuditLog,
  | '_id'
  | 'occurredAt'
  | 'actorId'
  | 'actorRole'
  | 'changes'
  | 'requestId'
  | 'ip'
  | 'userAgent'
> &
  Partial<Pick<AuditLog, 'changes' | 'actorId' | 'actorRole'>>;

/** Fills in who/where/when from the current request and returns the full document. */
export function buildAuditEntry(input: AuditEntryInput): AuditLog {
  const context = auditContext.getStore();
  const contextActor =
    context?.actorId && isUuid(context.actorId) ? context.actorId : null;
  const actorId = input.actorId !== undefined ? input.actorId : contextActor;
  return {
    _id: newId(),
    occurredAt: new Date(),
    requestId: context?.requestId,
    ip: context?.ip,
    userAgent: context?.userAgent,
    ...input,
    actorId,
    actorRole:
      input.actorRole ??
      (context?.actorRole as AuditLog['actorRole'] | undefined) ??
      (context ? 'ANONYMOUS' : 'SYSTEM'),
    changes: input.changes ?? [],
  };
}

/**
 * Inserts one audit entry. Pass a session to make it part of a transaction (data changes do), and a
 * connection when the caller has one; otherwise the default mongoose connection is used.
 */
export async function insertAuditEntry(
  entry: AuditLog,
  options: {
    session?: ClientSession;
    connection?: Pick<Connection, 'collection'>;
  } = {},
): Promise<void> {
  const connection = options.connection ?? mongoose.connection;
  await connection
    .collection(AUDIT_COLLECTION)
    .insertOne(
      entry as never,
      options.session ? { session: options.session } : undefined,
    );
}

/**
 * Inserts several audit entries in one round trip, so bulk writes (such as an enrollment's classes)
 * cost one audit insert instead of one per document. Takes the same options as {@link insertAuditEntry}.
 */
export async function insertAuditEntries(
  entries: AuditLog[],
  options: {
    session?: ClientSession;
    connection?: Pick<Connection, 'collection'>;
  } = {},
): Promise<void> {
  if (entries.length === 0) return;
  if (entries.length === 1) return insertAuditEntry(entries[0], options);
  const connection = options.connection ?? mongoose.connection;
  await connection
    .collection(AUDIT_COLLECTION)
    .insertMany(
      entries as never[],
      options.session
        ? { session: options.session, ordered: true }
        : { ordered: true },
    );
}

/**
 * Writes an entry for something that has already happened (an HTTP response, an email send).
 * It never throws, and does nothing while MongoDB is not connected, so audit trouble can't break
 * the operation it is describing.
 */
export async function recordAuditEntry(input: AuditEntryInput): Promise<void> {
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) {
    return;
  }
  try {
    await insertAuditEntry(buildAuditEntry(input));
  } catch (error) {
    console.error('Could not write audit log entry', {
      action: input.action,
      entity: input.entity,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
