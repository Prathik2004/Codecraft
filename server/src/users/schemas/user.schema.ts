import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export enum UserRole {
  TEACHER = 'TEACHER',
  PARENT = 'PARENT',
}

export interface User {
  _id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  phone?: string;
  timeZone: string;
  mustChangePassword: boolean;
  mustChangePasswordUntil?: Date;
  refreshTokenHash?: string;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<User>;

export const UserSchema = new Schema<User>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, required: true, enum: Object.values(UserRole) },
    phone: { type: String, trim: true },
    timeZone: { type: String, trim: true, required: true, default: 'UTC' },
    mustChangePassword: { type: Boolean, default: false },
    mustChangePasswordUntil: { type: Date },
    refreshTokenHash: { type: String, select: false },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
UserSchema.index({ email: 1 }, { unique: true });
UserSchema.index({ role: 1, isActive: 1 });
UserSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });
UserSchema.plugin(auditPlugin);
