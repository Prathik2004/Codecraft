import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export enum SubmissionStatus {
  SUBMITTED = 'SUBMITTED',
  EVALUATED = 'EVALUATED',
}

export interface AssignmentSubmission {
  _id: string;
  assignmentId: string;
  teacherId: string;
  childId: string;
  submittedBy: string;
  answer: string;
  status: SubmissionStatus;
  score?: number;
  feedback?: string;
  submittedAt: Date;
  evaluatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type AssignmentSubmissionDocument =
  HydratedDocument<AssignmentSubmission>;

export const AssignmentSubmissionSchema = new Schema<AssignmentSubmission>(
  {
    assignmentId: {
      type: String,
      ref: 'Assignment',
      required: true,
    },
    teacherId: { type: String, ref: 'Teacher', required: true },
    childId: { type: String, ref: 'Child', required: true },
    submittedBy: { type: String, ref: 'User', required: true },
    answer: { type: String, required: true, trim: true, maxlength: 20_000 },
    status: {
      type: String,
      required: true,
      enum: Object.values(SubmissionStatus),
      default: SubmissionStatus.SUBMITTED,
    },
    score: { type: Number, min: 0 },
    feedback: { type: String, trim: true, maxlength: 8_000 },
    submittedAt: { type: Date, default: Date.now },
    evaluatedAt: { type: Date },
  },
  { timestamps: true },
);
AssignmentSubmissionSchema.index(
  { assignmentId: 1, childId: 1 },
  { unique: true },
);
AssignmentSubmissionSchema.index({
  teacherId: 1,
  status: 1,
  submittedAt: -1,
});
AssignmentSubmissionSchema.index({ childId: 1, submittedAt: -1 });
AssignmentSubmissionSchema.plugin(auditPlugin);
