import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface Child {
  _id: string;
  parentId: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: Date;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ChildDocument = HydratedDocument<Child>;

export const ChildSchema = new Schema<Child>(
  {
    parentId: { type: String, ref: 'User', required: true },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    dateOfBirth: { type: Date },
    isArchived: { type: Boolean, default: false },
  },
  { timestamps: true },
);
ChildSchema.index({ parentId: 1, isArchived: 1, lastName: 1 });
ChildSchema.plugin(auditPlugin);
