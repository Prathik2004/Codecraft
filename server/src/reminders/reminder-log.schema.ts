import { HydratedDocument, Schema } from 'mongoose';

export enum ReminderKind {
  CLASS_UPCOMING = 'CLASS_UPCOMING',
  INVOICE_DUE_SOON = 'INVOICE_DUE_SOON',
  INVOICE_OVERDUE = 'INVOICE_OVERDUE',
  ASSIGNMENT_POSTED = 'ASSIGNMENT_POSTED',
}

export enum ReminderLogStatus {
  SENDING = 'SENDING',
  SENT = 'SENT',
  FAILED = 'FAILED',
}

/**
 * One row per reminder email we have decided to send. The unique `key` (for example
 * `CLASS_UPCOMING:<classId>:<startTime>:<parentId>`) is claimed before sending, so a reminder goes
 * out at most once even if the job runs on several servers or overlaps itself.
 */
export interface ReminderLog {
  _id: string;
  key: string;
  kind: ReminderKind;
  recipientId: string;
  status: ReminderLogStatus;
  attempts: number;
  retryAfter?: Date;
  sentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type ReminderLogDocument = HydratedDocument<ReminderLog>;

export const ReminderLogSchema = new Schema<ReminderLog>(
  {
    key: { type: String, required: true, maxlength: 300 },
    kind: { type: String, required: true, enum: Object.values(ReminderKind) },
    recipientId: { type: String, ref: 'User', required: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(ReminderLogStatus),
      default: ReminderLogStatus.SENDING,
    },
    attempts: { type: Number, required: true, default: 1 },
    retryAfter: { type: Date },
    sentAt: { type: Date },
  },
  { timestamps: true },
);
ReminderLogSchema.index({ key: 1 }, { unique: true });
// The ledger only needs to outlive the reminder windows; drop rows after a year.
ReminderLogSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 365 * 24 * 60 * 60 },
);
