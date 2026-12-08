import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface CourseModule {
  _id: string;
  courseId: string;
  title: string;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

export type CourseModuleDocument = HydratedDocument<CourseModule>;

export const CourseModuleSchema = new Schema<CourseModule>(
  {
    courseId: {
      type: String,
      ref: 'Course',
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    position: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);
CourseModuleSchema.index({ courseId: 1, position: 1 }, { unique: true });
CourseModuleSchema.plugin(auditPlugin);
