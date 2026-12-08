import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export enum LessonResourceType {
  DOCUMENT = 'DOCUMENT',
  PDF = 'PDF',
  PPT = 'PPT',
  VIDEO = 'VIDEO',
  CODE = 'CODE',
  LINK = 'LINK',
}

export interface LessonResource {
  _id: string;
  lessonId: string;
  title: string;
  type: LessonResourceType;
  url?: string;
  storageKey?: string;
  contentType?: string;
  originalName?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type LessonResourceDocument = HydratedDocument<LessonResource>;

export const LessonResourceSchema = new Schema<LessonResource>(
  {
    lessonId: {
      type: String,
      ref: 'Lesson',
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    type: {
      type: String,
      required: true,
      enum: Object.values(LessonResourceType),
    },
    url: { type: String, trim: true, maxlength: 2_000 },
    storageKey: { type: String, trim: true, maxlength: 1_000 },
    contentType: { type: String, trim: true, maxlength: 120 },
    originalName: { type: String, trim: true, maxlength: 255 },
  },
  { timestamps: true },
);
LessonResourceSchema.index({ lessonId: 1, createdAt: -1 });
LessonResourceSchema.plugin(auditPlugin);
