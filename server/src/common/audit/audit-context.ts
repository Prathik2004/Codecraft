import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface AuditContext {
  actorId?: string;
  actorRole?: string;
  requestId: string;
  ip?: string;
  userAgent?: string;
}

export const auditContext = new AsyncLocalStorage<AuditContext>();

/**
 * Records who is acting for the rest of the current request. The request's own context object is
 * updated in place, so the HTTP audit entry written when the response finishes sees the actor too.
 */
export function setAuditActor(actorId: string, actorRole: string): void {
  const store = auditContext.getStore();
  if (store) {
    store.actorId = actorId;
    store.actorRole = actorRole;
  } else {
    auditContext.enterWith({ requestId: randomUUID(), actorId, actorRole });
  }
}

/**
 * Runs `work` as the given actor while keeping the request id, IP and user agent of the current
 * request. If the request has no actor yet (sign-in, refresh, sign-out), it becomes this actor.
 */
export function runAsAuditActor<T>(
  actorId: string,
  actorRole: string,
  work: () => T,
): T {
  const store = auditContext.getStore();
  if (store && !store.actorId) {
    store.actorId = actorId;
    store.actorRole = actorRole;
  }
  return auditContext.run(
    {
      ...(store ?? { requestId: randomUUID() }),
      actorId,
      actorRole,
    },
    work,
  );
}
