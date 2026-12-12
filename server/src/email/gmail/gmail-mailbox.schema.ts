import { HydratedDocument, Schema } from 'mongoose';

export enum GmailMailboxStatus {
  /** Sending works. */
  ACTIVE = 'ACTIVE',
  /** Google refused the stored token (revoked, password changed, scope removed). The teacher must reconnect. */
  NEEDS_RECONNECT = 'NEEDS_RECONNECT',
}

/**
 * One row per Gmail address the server sends from: a teacher's connected Gmail, and the Codecraft
 * account (whose token comes from the environment, so its row only holds the push cursor).
 */
export interface GmailMailbox {
  _id: string;
  /** Lowercased Gmail address, as Google reports it. */
  address: string;
  /** Set when a teacher connected this mailbox. */
  teacherId?: string;
  /** AES-256-GCM sealed refresh token (see token-crypto.ts). Never selected by default. */
  refreshTokenCipher?: string;
  scopes: string[];
  status: GmailMailboxStatus;
  lastError?: { code?: string; message?: string; at: Date };
  connectedAt?: Date;
  /** Gmail history id that bounce processing has read up to. */
  historyId?: string;
  watchExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type GmailMailboxDocument = HydratedDocument<GmailMailbox>;

export const GmailMailboxSchema = new Schema<GmailMailbox>(
  {
    address: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    teacherId: { type: String, ref: 'Teacher' },
    refreshTokenCipher: { type: String, select: false },
    scopes: { type: [String], default: [] },
    status: {
      type: String,
      required: true,
      enum: Object.values(GmailMailboxStatus),
      default: GmailMailboxStatus.ACTIVE,
    },
    lastError: {
      type: new Schema(
        { code: String, message: String, at: Date },
        { _id: false },
      ),
    },
    connectedAt: { type: Date },
    historyId: { type: String },
    watchExpiresAt: { type: Date },
  },
  { timestamps: true, collection: 'gmail_mailboxes' },
);
GmailMailboxSchema.index({ address: 1 }, { unique: true });
GmailMailboxSchema.index(
  { teacherId: 1 },
  { unique: true, partialFilterExpression: { teacherId: { $type: 'string' } } },
);
GmailMailboxSchema.index({ watchExpiresAt: 1 }, { sparse: true });
