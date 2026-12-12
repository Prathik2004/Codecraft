import { HydratedDocument, Schema } from 'mongoose';

export enum LiveEventType {
  JOINED = 'JOINED',
  LEFT = 'LEFT',
  /** The student switched to another tab or window during class. */
  FOCUS_LOST = 'FOCUS_LOST',
  FOCUS_BACK = 'FOCUS_BACK',
}

export enum LiveParticipantRole {
  TEACHER = 'TEACHER',
  STUDENT = 'STUDENT',
  /** A parent watching quietly from another device: sees and hears the class, sends nothing. */
  OBSERVER = 'OBSERVER',
}

/**
 * One join, leave or focus change in a live class. Attendance is suggested from these events, and they stay as a
 * record of who was in the room and when.
 */
export interface LiveSessionEvent {
  _id: string;
  classSessionId: string;
  userId: string;
  role: LiveParticipantRole;
  type: LiveEventType;
  at: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type LiveSessionEventDocument = HydratedDocument<LiveSessionEvent>;

export const LiveSessionEventSchema = new Schema<LiveSessionEvent>(
  {
    classSessionId: { type: String, ref: 'ClassSession', required: true },
    userId: { type: String, ref: 'User', required: true },
    role: {
      type: String,
      required: true,
      enum: Object.values(LiveParticipantRole),
    },
    type: { type: String, required: true, enum: Object.values(LiveEventType) },
    at: { type: Date, required: true },
  },
  { timestamps: true },
);
LiveSessionEventSchema.index({ classSessionId: 1, at: 1 });
