import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export enum ClassSessionStatus {
  SCHEDULED = 'SCHEDULED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export enum AttendanceStatus {
  PRESENT = 'PRESENT',
  LATE = 'LATE',
  ABSENT = 'ABSENT',
  NOT_RECORDED = 'NOT_RECORDED',
}

export interface ClassSession {
  _id: string;
  teacherId: string;
  childId: string;
  courseId: string;
  enrollmentId: string;
  lessonId?: string;
  number?: number;
  title?: string;
  scheduledAt: Date;
  durationMinutes: number;
  meetingUrl?: string;
  status: ClassSessionStatus;
  attendance: AttendanceStatus;
  feeCents: number;
  createdBy: string;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type ClassSessionDocument = HydratedDocument<ClassSession>;

export const ClassSessionSchema = new Schema<ClassSession>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    childId: { type: String, ref: 'Child', required: true },
    courseId: { type: String, ref: 'Course', required: true },
    enrollmentId: {
      type: String,
      ref: 'CourseEnrollment',
      required: true,
    },
    lessonId: { type: String, ref: 'Lesson' },
    number: { type: Number, min: 1 },
    title: { type: String, trim: true, maxlength: 160 },
    scheduledAt: { type: Date, required: true },
    durationMinutes: {
      type: Number,
      required: true,
      min: 15,
      max: 240,
      default: 60,
    },
    meetingUrl: { type: String, trim: true, maxlength: 2_000 },
    status: {
      type: String,
      required: true,
      enum: Object.values(ClassSessionStatus),
      default: ClassSessionStatus.SCHEDULED,
    },
    attendance: {
      type: String,
      required: true,
      enum: Object.values(AttendanceStatus),
      default: AttendanceStatus.NOT_RECORDED,
    },
    feeCents: { type: Number, required: true, min: 0 },
    createdBy: { type: String, ref: 'User', required: true },
    completedAt: { type: Date },
  },
  { timestamps: true },
);
ClassSessionSchema.index(
  { teacherId: 1, scheduledAt: 1 },
  {
    unique: true,
    partialFilterExpression: { status: ClassSessionStatus.SCHEDULED },
  },
);
ClassSessionSchema.index(
  { childId: 1, scheduledAt: 1 },
  {
    unique: true,
    partialFilterExpression: { status: ClassSessionStatus.SCHEDULED },
  },
);
ClassSessionSchema.index({ teacherId: 1, status: 1, scheduledAt: 1 });
ClassSessionSchema.index({ childId: 1, status: 1, scheduledAt: 1 });
ClassSessionSchema.index({ courseId: 1, scheduledAt: 1 });
ClassSessionSchema.plugin(auditPlugin);
