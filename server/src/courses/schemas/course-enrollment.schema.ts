import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface CourseEnrollment {
  _id: string;
  childId: string;
  courseId: string;
  teacherId: string;
  feePerClassCents: number;
  meetingUrl?: string;
  weekdays: number[];
  startMinute: number;
  timeZone: string;
  enrolledAt: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CourseEnrollmentDocument = HydratedDocument<CourseEnrollment>;

export const CourseEnrollmentSchema = new Schema<CourseEnrollment>(
  {
    childId: {
      type: String,
      ref: 'Child',
      required: true,
      index: true,
    },
    courseId: {
      type: String,
      ref: 'Course',
      required: true,
      index: true,
    },
    teacherId: {
      type: String,
      ref: 'Teacher',
      required: true,
      index: true,
    },
    feePerClassCents: { type: Number, required: true, min: 0 },
    meetingUrl: { type: String, trim: true, maxlength: 2_000 },
    weekdays: { type: [Number], required: true, default: [] },
    startMinute: { type: Number, min: 0, max: 1_380, required: true },
    timeZone: { type: String, trim: true, required: true, default: 'UTC' },
    enrolledAt: { type: Date, default: Date.now },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
CourseEnrollmentSchema.index(
  { childId: 1, courseId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);
CourseEnrollmentSchema.index({ teacherId: 1, childId: 1, isActive: 1 });
CourseEnrollmentSchema.plugin(auditPlugin);
