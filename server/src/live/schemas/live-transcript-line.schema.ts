import { HydratedDocument, Schema } from 'mongoose';
import { LiveParticipantRole } from './live-session-event.schema';

export const MAX_CAPTION_LENGTH = 500;

/** One finished sentence of live captions, kept as the class transcript. */
export interface LiveTranscriptLine {
  _id: string;
  classSessionId: string;
  userId: string;
  speakerName: string;
  role: LiveParticipantRole;
  text: string;
  at: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type LiveTranscriptLineDocument = HydratedDocument<LiveTranscriptLine>;

export const LiveTranscriptLineSchema = new Schema<LiveTranscriptLine>(
  {
    classSessionId: { type: String, ref: 'ClassSession', required: true },
    userId: { type: String, ref: 'User', required: true },
    speakerName: { type: String, required: true, trim: true, maxlength: 160 },
    role: {
      type: String,
      required: true,
      enum: Object.values(LiveParticipantRole),
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: MAX_CAPTION_LENGTH,
    },
    at: { type: Date, required: true },
  },
  { timestamps: true },
);
LiveTranscriptLineSchema.index({ classSessionId: 1, at: 1 });
