import { HydratedDocument, Schema } from 'mongoose';
import { LiveParticipantRole } from './live-session-event.schema';

export const MAX_CHAT_MESSAGE_LENGTH = 1_000;

/** A chat message sent during a live class, kept so the class history can be reviewed later. */
export interface LiveChatMessage {
  _id: string;
  classSessionId: string;
  userId: string;
  senderName: string;
  role: LiveParticipantRole;
  text: string;
  createdAt: Date;
  updatedAt: Date;
}

export type LiveChatMessageDocument = HydratedDocument<LiveChatMessage>;

export const LiveChatMessageSchema = new Schema<LiveChatMessage>(
  {
    classSessionId: { type: String, ref: 'ClassSession', required: true },
    userId: { type: String, ref: 'User', required: true },
    senderName: { type: String, required: true, trim: true, maxlength: 160 },
    role: {
      type: String,
      required: true,
      enum: Object.values(LiveParticipantRole),
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: MAX_CHAT_MESSAGE_LENGTH,
    },
  },
  { timestamps: true },
);
LiveChatMessageSchema.index({ classSessionId: 1, createdAt: 1 });
