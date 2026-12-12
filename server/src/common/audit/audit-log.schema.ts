import { HydratedDocument, Schema } from 'mongoose';
import { UserRole } from '../../users/schemas/user.schema';

/** What kind of operation an entry records. */
export enum AuditCategory {
  /** A document was created, changed or deleted in MongoDB. */
  DATA = 'DATA',
  /** An API request reached the server (every method, including reads). */
  HTTP = 'HTTP',
  /** An email was sent through Gmail (or failed to be), or a sent email bounced. */
  EMAIL = 'EMAIL',
  /** Sign-up, sign-in, sign-out, session refresh and password changes. */
  AUTH = 'AUTH',
}

export enum AuditAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
  HTTP_REQUEST = 'HTTP_REQUEST',
  EMAIL_SEND = 'EMAIL_SEND',
  SIGNUP = 'SIGNUP',
  LOGIN = 'LOGIN',
  LOGOUT = 'LOGOUT',
  TOKEN_REFRESH = 'TOKEN_REFRESH',
  PASSWORD_CHANGE = 'PASSWORD_CHANGE',
  PASSWORD_RESET_REQUEST = 'PASSWORD_RESET_REQUEST',
  PASSWORD_RESET = 'PASSWORD_RESET',
  /** A delivery failure notice (bounce) arrived for an email we sent. */
  EMAIL_BOUNCE = 'EMAIL_BOUNCE',
  GMAIL_CONNECT = 'GMAIL_CONNECT',
  GMAIL_DISCONNECT = 'GMAIL_DISCONNECT',
  /** Google refused a teacher's stored Gmail token; they must reconnect. */
  GMAIL_RECONNECT_REQUIRED = 'GMAIL_RECONNECT_REQUIRED',
}

export enum AuditOutcome {
  SUCCESS = 'SUCCESS',
  FAILURE = 'FAILURE',
}

export interface AuditChange {
  [key: string]: unknown;
  path: string;
  before?: unknown;
  after?: unknown;
}

export interface AuditError {
  code?: string;
  message?: string;
  statusCode?: number;
}

export interface AuditHttpDetails {
  method: string;
  /** Path without the query string, e.g. `/api/v1/students/123`. */
  path: string;
  /** The matched route pattern, e.g. `/api/v1/students/:studentId`, when one matched. */
  route?: string;
  statusCode: number;
  durationMs: number;
  /** Query parameters, with secret values removed. */
  query?: Record<string, unknown>;
  /** Request body, with passwords, tokens and other secrets removed. */
  body?: unknown;
  /** Uploaded files (name, type and size only, never their contents). */
  files?: Array<{
    field?: string;
    name?: string;
    type?: string;
    size?: number;
  }>;
  /** Set when the client disconnected before the response finished. */
  aborted?: boolean;
}

export interface AuditEmailDetails {
  provider: 'gmail';
  /** Which template was sent, e.g. `password-reset`. */
  template: string;
  to: string;
  toName?: string;
  /** The Gmail address the message was sent from. */
  from?: string;
  subject?: string;
  /** Gmail's message id (open it at https://mail.google.com/mail/u/0/#all/<id> in the sender's mailbox). */
  messageId?: string;
  /** Gmail's thread id. Bounces arrive in the same thread, which is how they are matched. */
  threadId?: string;
  /** Whose mailbox sent it: the teacher's connected Gmail or the shared Codecraft account. */
  sentVia?: 'teacher' | 'codecraft';
  /** Why a teacher email went from the Codecraft account instead, e.g. `TEACHER_GMAIL_NOT_CONNECTED`. */
  fallbackReason?: string;
  /** HTTP status Gmail answered with when it refused the message. */
  providerStatusCode?: number;
  /** For EMAIL_BOUNCE entries: the Gmail id of the delivery failure notice. */
  bounceMessageId?: string;
  /** Non-secret facts about the email, e.g. the learner's name or link expiry. */
  metadata?: Record<string, unknown>;
}

export interface AuditAuthDetails {
  /** The email the person signed in or signed up with (as typed, for failed attempts). */
  email?: string;
  /** Why the attempt failed, e.g. `WRONG_PASSWORD` or `UNKNOWN_EMAIL`. */
  reason?: string;
  /** Non-secret extras, e.g. whether a temporary password must be changed. */
  metadata?: Record<string, unknown>;
}

export interface AuditLog {
  _id: string;
  category: AuditCategory;
  actorId: string | null;
  actorRole: UserRole | 'SYSTEM' | 'ANONYMOUS';
  action: AuditAction;
  outcome: AuditOutcome;
  entity: string;
  entityId?: string;
  changes: AuditChange[];
  http?: AuditHttpDetails;
  email?: AuditEmailDetails;
  auth?: AuditAuthDetails;
  error?: AuditError;
  requestId?: string;
  ip?: string;
  userAgent?: string;
  occurredAt: Date;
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
    category: {
      type: String,
      required: true,
      enum: Object.values(AuditCategory),
      default: AuditCategory.DATA,
    },
    actorId: { type: String, ref: 'User', default: null },
    actorRole: { type: String, required: true },
    action: { type: String, required: true, enum: Object.values(AuditAction) },
    outcome: {
      type: String,
      required: true,
      enum: Object.values(AuditOutcome),
      default: AuditOutcome.SUCCESS,
    },
    entity: { type: String, required: true, trim: true },
    entityId: { type: String, trim: true },
    changes: { type: [auditChangeSchema], default: [] },
    http: { type: Schema.Types.Mixed },
    email: { type: Schema.Types.Mixed },
    auth: { type: Schema.Types.Mixed },
    error: { type: Schema.Types.Mixed },
    requestId: { type: String, trim: true },
    ip: { type: String, trim: true },
    userAgent: { type: String, trim: true, maxlength: 512 },
    occurredAt: { type: Date, required: true, default: Date.now },
  },
  { collection: 'audit_logs', versionKey: false },
);
AuditLogSchema.index({ actorId: 1, occurredAt: -1, _id: -1 });
AuditLogSchema.index({ entity: 1, entityId: 1, occurredAt: -1 });
AuditLogSchema.index({ category: 1, occurredAt: -1 });
AuditLogSchema.index({ requestId: 1 });
AuditLogSchema.index({ 'email.to': 1, occurredAt: -1 }, { sparse: true });
AuditLogSchema.index({ 'auth.email': 1, occurredAt: -1 }, { sparse: true });
AuditLogSchema.index({ 'email.threadId': 1 }, { sparse: true });
