import { HydratedDocument, Schema } from 'mongoose';

/** Fits the API's 1 MB request limit. A mostly white board saved as WebP is usually under 200 KB. */
export const MAX_SNAPSHOT_CHARS = 950_000;
export const MAX_SNAPSHOTS_PER_CLASS = 20;

/** A picture of the whiteboard, saved when the class ends and before the board is cleared. */
export interface LiveWhiteboardSnapshot {
  _id: string;
  classSessionId: string;
  image: string;
  reason: 'CLEARED' | 'ENDED' | 'MANUAL';
  takenAt: Date;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export type LiveWhiteboardSnapshotDocument =
  HydratedDocument<LiveWhiteboardSnapshot>;

export const LiveWhiteboardSnapshotSchema = new Schema<LiveWhiteboardSnapshot>(
  {
    classSessionId: { type: String, ref: 'ClassSession', required: true },
    image: { type: String, required: true, maxlength: MAX_SNAPSHOT_CHARS },
    reason: {
      type: String,
      required: true,
      enum: ['CLEARED', 'ENDED', 'MANUAL'],
    },
    takenAt: { type: Date, required: true },
    createdBy: { type: String, ref: 'User', required: true },
  },
  { timestamps: true },
);
LiveWhiteboardSnapshotSchema.index({ classSessionId: 1, takenAt: 1 });
