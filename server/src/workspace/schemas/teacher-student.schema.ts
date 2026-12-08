import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface TeacherStudent {
  _id: string;
  teacherId: string;
  childId: string;
  linkedBy: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type TeacherStudentDocument = HydratedDocument<TeacherStudent>;

export const TeacherStudentSchema = new Schema<TeacherStudent>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    childId: { type: String, ref: 'Child', required: true },
    linkedBy: { type: String, ref: 'User', required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
TeacherStudentSchema.index(
  { teacherId: 1, childId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);
TeacherStudentSchema.index({ teacherId: 1, isActive: 1, childId: 1 });
TeacherStudentSchema.index({ childId: 1, isActive: 1, teacherId: 1 });
TeacherStudentSchema.plugin(auditPlugin);
