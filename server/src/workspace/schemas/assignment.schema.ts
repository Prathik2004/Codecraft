import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface Assignment {
  _id: string;
  teacherId: string;
  courseId: string;
  lessonId?: string;
  targetChildIds: string[];
  isTargeted: boolean;
  title: string;
  instructions: string;
  maxScore: number;
  dueAt?: Date;
  isActive: boolean;
  /** Prepared ahead for a class (lesson). Parents never see it; assigning copies it to the child. */
  isTemplate: boolean;
  /** On an assigned copy: the prepared homework it came from, and the live class it was assigned in. */
  sourceTemplateId?: string;
  classSessionId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type AssignmentDocument = HydratedDocument<Assignment>;

export const AssignmentSchema = new Schema<Assignment>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    courseId: { type: String, ref: 'Course', required: true },
    lessonId: { type: String, ref: 'Lesson' },
    targetChildIds: {
      type: [{ type: String, ref: 'Child' }],
      default: [],
    },
    isTargeted: { type: Boolean, default: false },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    instructions: {
      type: String,
      required: true,
      trim: true,
      maxlength: 8_000,
    },
    maxScore: {
      type: Number,
      required: true,
      min: 1,
      max: 10_000,
      default: 100,
    },
    dueAt: { type: Date },
    isActive: { type: Boolean, default: true },
    isTemplate: { type: Boolean, default: false },
    sourceTemplateId: { type: String, ref: 'Assignment' },
    classSessionId: { type: String, ref: 'ClassSession' },
  },
  { timestamps: true },
);
AssignmentSchema.index({
  teacherId: 1,
  isActive: 1,
  dueAt: 1,
});
AssignmentSchema.index({
  courseId: 1,
  isActive: 1,
  isTargeted: 1,
  targetChildIds: 1,
});
AssignmentSchema.index({ teacherId: 1, courseId: 1, isTemplate: 1 });
AssignmentSchema.index({ sourceTemplateId: 1, targetChildIds: 1 });
AssignmentSchema.plugin(auditPlugin);
