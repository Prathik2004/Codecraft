import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export enum InvoiceStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  VOID = 'VOID',
}

export interface Invoice {
  _id: string;
  teacherId: string;
  parentId: string;
  childId: string;
  courseId?: string;
  enrollmentId?: string;
  number: string;
  description: string;
  amountCents: number;
  currency: string;
  status: InvoiceStatus;
  dueAt?: Date;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type InvoiceDocument = HydratedDocument<Invoice>;

export const InvoiceSchema = new Schema<Invoice>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    parentId: { type: String, ref: 'User', required: true },
    childId: { type: String, ref: 'Child', required: true },
    courseId: { type: String, ref: 'Course' },
    enrollmentId: {
      type: String,
      ref: 'CourseEnrollment',
    },
    number: { type: String, required: true, trim: true, unique: true },
    description: { type: String, required: true, trim: true, maxlength: 240 },
    amountCents: { type: Number, required: true, min: 0 },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 3,
      maxlength: 3,
      default: 'USD',
    },
    status: {
      type: String,
      required: true,
      enum: Object.values(InvoiceStatus),
      default: InvoiceStatus.PENDING,
    },
    dueAt: { type: Date },
    paidAt: { type: Date },
  },
  { timestamps: true },
);
InvoiceSchema.index({ parentId: 1, status: 1, createdAt: -1 });
InvoiceSchema.index({ teacherId: 1, status: 1, createdAt: -1 });
InvoiceSchema.index({ childId: 1, createdAt: -1 });
InvoiceSchema.plugin(auditPlugin);
