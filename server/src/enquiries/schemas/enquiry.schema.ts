import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export enum EnquiryStatus {
  NEW = 'NEW',
  REVIEWED = 'REVIEWED',
  CLOSED = 'CLOSED',
}

export interface Enquiry {
  _id: string;
  name: string;
  email: string;
  learnerAgeRange?: string;
  message: string;
  status: EnquiryStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type EnquiryDocument = HydratedDocument<Enquiry>;

export const EnquirySchema = new Schema<Enquiry>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, lowercase: true, trim: true },
    learnerAgeRange: { type: String, trim: true, maxlength: 40 },
    message: { type: String, required: true, trim: true, maxlength: 2_000 },
    status: {
      type: String,
      required: true,
      enum: Object.values(EnquiryStatus),
      default: EnquiryStatus.NEW,
    },
  },
  { timestamps: true },
);
EnquirySchema.index({ email: 1 });
EnquirySchema.index({ status: 1, createdAt: -1 });
EnquirySchema.plugin(auditPlugin);
