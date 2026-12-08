import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface Course {
  _id: string;
  teacherId: string;
  title: string;
  description: string;
  classCount?: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CourseDocument = HydratedDocument<Course>;

export const CourseSchema = new Schema<Course>(
  {
    teacherId: {
      type: String,
      ref: 'Teacher',
      required: true,
    },
    title: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    classCount: { type: Number, min: 1, max: 200 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
CourseSchema.index({ teacherId: 1, isActive: 1, title: 1 });
CourseSchema.plugin(auditPlugin);
