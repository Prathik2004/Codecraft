import { HydratedDocument, Schema, Types } from 'mongoose';
import { auditPlugin } from '../../common/audit/audit-plugin';

export interface QuizQuestion {
  _id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  points: number;
}

export interface Quiz {
  _id: string;
  teacherId: string;
  courseId: string;
  lessonId?: string;
  title: string;
  questions: QuizQuestion[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type QuizDocument = HydratedDocument<Quiz>;

const quizQuestionSchema = new Schema<QuizQuestion>(
  {
    prompt: { type: String, required: true, trim: true, maxlength: 2_000 },
    choices: {
      type: [String],
      required: true,
      validate: (choices: string[]) =>
        choices.length >= 2 && choices.length <= 8,
    },
    correctChoice: { type: Number, required: true, min: 0, max: 7 },
    points: { type: Number, required: true, min: 1, max: 1_000, default: 1 },
  },
  { _id: true },
);

export const QuizSchema = new Schema<Quiz>(
  {
    teacherId: { type: String, ref: 'Teacher', required: true },
    courseId: { type: String, ref: 'Course', required: true },
    lessonId: { type: String, ref: 'Lesson' },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    questions: { type: [quizQuestionSchema], required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
QuizSchema.index({ teacherId: 1, isActive: 1, createdAt: -1 });
QuizSchema.index({ courseId: 1, isActive: 1 });
QuizSchema.plugin(auditPlugin);
