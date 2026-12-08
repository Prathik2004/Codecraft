import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

/**
 * A teacher's professional profile. The login identity (email, password, tokens) stays on the
 * `users` collection; this collection holds everything specific to teaching.
 *
 * `_id` is the same value as the teacher's `users._id` (one-to-one), so every `teacherId` field in the
 * database is a reference to this collection and also resolves to the teacher's login.
 */
export interface Teacher {
  _id: string;
  userId: string;
  name: string;
  email: string;
  phone?: string;
  meetingUrl?: string;
  timeZone: string;
  currency: string;
  onboardingCompleted: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type TeacherDocument = HydratedDocument<Teacher>;

export const TeacherSchema = new Schema<Teacher>(
  {
    userId: {
      type: String,
      ref: 'User',
      required: true,
      unique: true,
    },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    meetingUrl: { type: String, trim: true, maxlength: 2_000 },
    timeZone: { type: String, trim: true, required: true, default: 'UTC' },
    currency: {
      type: String,
      trim: true,
      uppercase: true,
      minlength: 3,
      maxlength: 3,
      required: true,
      default: 'USD',
    },
    onboardingCompleted: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
TeacherSchema.index({ email: 1 }, { unique: true });
TeacherSchema.index({ isActive: 1 });
TeacherSchema.plugin(auditPlugin);
