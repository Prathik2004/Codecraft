import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export type LessonCodingLanguage = 'javascript' | 'html-css' | 'python';

export interface Lesson {
  _id: string;
  moduleId: string;
  title: string;
  objectives: string[];
  homeworkInstruction?: string;
  expectedResult?: string;
  expectedImageKey?: string;
  expectedImageUrl?: string;
  expectedImageContentType?: string;
  expectedImageName?: string;
  starterCode?: string;
  codingLanguage: LessonCodingLanguage;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

export type LessonDocument = HydratedDocument<Lesson>;

export const LessonSchema = new Schema<Lesson>(
  {
    moduleId: {
      type: String,
      ref: 'CourseModule',
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    objectives: { type: [String], default: [] },
    homeworkInstruction: { type: String, trim: true, maxlength: 8_000 },
    expectedResult: { type: String, trim: true, maxlength: 8_000 },
    expectedImageKey: { type: String, trim: true, maxlength: 1_000 },
    expectedImageUrl: { type: String, trim: true, maxlength: 2_000 },
    expectedImageContentType: { type: String, trim: true, maxlength: 120 },
    expectedImageName: { type: String, trim: true, maxlength: 255 },
    starterCode: { type: String, trim: true, maxlength: 20_000 },
    codingLanguage: {
      type: String,
      enum: ['javascript', 'html-css', 'python'],
      default: 'javascript',
    },
    position: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);
LessonSchema.index({ moduleId: 1, position: 1 }, { unique: true });
LessonSchema.plugin(auditPlugin);
