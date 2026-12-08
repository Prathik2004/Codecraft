import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export enum ClassPaymentStatus {
  TO_RECEIVE = 'TO_RECEIVE',
  RECEIVED = 'RECEIVED',
}

export interface ClassPayment {
  _id: string;
  teacherId: string;
  childId: string;
  courseId: string;
  classSessionId: string;
  amountCents: number;
  status: ClassPaymentStatus;
  receivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type ClassPaymentDocument = HydratedDocument<ClassPayment>;

export const ClassPaymentSchema = new Schema<ClassPayment>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    childId: { type: String, ref: 'Child', required: true },
    courseId: { type: String, ref: 'Course', required: true },
    classSessionId: {
      type: String,
      ref: 'ClassSession',
      required: true,
      unique: true,
    },
    amountCents: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      required: true,
      enum: Object.values(ClassPaymentStatus),
      default: ClassPaymentStatus.TO_RECEIVE,
    },
    receivedAt: { type: Date },
  },
  { timestamps: true },
);
ClassPaymentSchema.index({ teacherId: 1, status: 1, createdAt: -1 });
ClassPaymentSchema.index({ childId: 1, createdAt: -1 });
ClassPaymentSchema.plugin(auditPlugin);
