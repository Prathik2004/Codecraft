import { AsyncLocalStorage } from 'node:async_hooks';

export interface AuditContext {
  actorId?: string;
  actorRole?: string;
  requestId: string;
  ip?: string;
  userAgent?: string;
}

export const auditContext = new AsyncLocalStorage<AuditContext>();
