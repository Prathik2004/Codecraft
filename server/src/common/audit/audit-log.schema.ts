import { HydratedDocument, Schema, Types } from 'mongoose';
import { UserRole } from '../../users/schemas/user.schema';

export enum AuditAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
}

export interface AuditLog {
  _id: string;
  actorId: string | null;
  actorRole: UserRole | 'SYSTEM' | 'ANONYMOUS';
  action: AuditAction;
  entity: string;
  entityId?: string;
  changes: AuditChange[];
  requestId?: string;
  ip?: string;
  userAgent?: string;
  occurredAt: Date;
}

export interface AuditChange {
  [key: string]: unknown;
  path: string;
  before?: unknown;
  after?: unknown;
}

export type AuditLogDocument = HydratedDocument<AuditLog>;

const auditChangeSchema = new Schema<AuditChange>(
  {
    path: { type: String, required: true },
    before: { type: Schema.Types.Mixed },
    after: { type: Schema.Types.Mixed },
  },
  { _id: false, strict: false },
);

export const AuditLogSchema = new Schema<AuditLog>(
  {
    actorId: { type: String, ref: 'User', default: null },
    actorRole: { type: String, required: true },
    action: { type: String, required: true, enum: Object.values(AuditAction) },
    entity: { type: String, required: true, trim: true },
    entityId: { type: String, trim: true },
    changes: { type: [auditChangeSchema], default: [] },
    requestId: { type: String, trim: true },
    ip: { type: String, trim: true },
    userAgent: { type: String, trim: true, maxlength: 512 },
    occurredAt: { type: Date, required: true, default: Date.now },
  },
  { collection: 'audit_logs', versionKey: false },
);
AuditLogSchema.index({ actorId: 1, occurredAt: -1, _id: -1 });
AuditLogSchema.index({ entity: 1, entityId: 1, occurredAt: -1 });
