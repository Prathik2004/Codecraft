import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface QuizAnswer {
  questionId: string;
  selectedChoice: number;
}

export interface QuizAttempt {
  _id: string;
  quizId: string;
  teacherId: string;
  childId: string;
  submittedBy: string;
  answers: QuizAnswer[];
  score: number;
  maxScore: number;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type QuizAttemptDocument = HydratedDocument<QuizAttempt>;

const quizAnswerSchema = new Schema<QuizAnswer>(
  {
    questionId: { type: String, required: true },
    selectedChoice: { type: Number, required: true, min: 0, max: 7 },
  },
  { _id: false },
);

export const QuizAttemptSchema = new Schema<QuizAttempt>(
  {
    quizId: { type: String, ref: 'Quiz', required: true },
    teacherId: { type: String, ref: 'Teacher', required: true },
    childId: { type: String, ref: 'Child', required: true },
    submittedBy: { type: String, ref: 'User', required: true },
    answers: { type: [quizAnswerSchema], default: [] },
    score: { type: Number, required: true, min: 0 },
    maxScore: { type: Number, required: true, min: 0 },
    submittedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);
QuizAttemptSchema.index({ quizId: 1, childId: 1 }, { unique: true });
QuizAttemptSchema.index({ teacherId: 1, submittedAt: -1 });
QuizAttemptSchema.index({ childId: 1, submittedAt: -1 });
QuizAttemptSchema.plugin(auditPlugin);
