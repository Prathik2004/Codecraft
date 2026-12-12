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
  /** Prepared ahead for a class (lesson). Parents never see it; assigning copies it to the child. */
  isTemplate: boolean;
  /** Quizzes assigned from a class go to that child only. Older quizzes are for the whole course. */
  targetChildIds: string[];
  isTargeted: boolean;
  sourceTemplateId?: string;
  classSessionId?: string;
  dueAt?: Date;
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
    isTemplate: { type: Boolean, default: false },
    targetChildIds: { type: [{ type: String, ref: 'Child' }], default: [] },
    isTargeted: { type: Boolean, default: false },
    sourceTemplateId: { type: String, ref: 'Quiz' },
    classSessionId: { type: String, ref: 'ClassSession' },
    dueAt: { type: Date },
  },
  { timestamps: true },
);
QuizSchema.index({ teacherId: 1, isActive: 1, createdAt: -1 });
QuizSchema.index({ courseId: 1, isActive: 1 });
QuizSchema.index({ teacherId: 1, courseId: 1, isTemplate: 1 });
QuizSchema.index({ sourceTemplateId: 1, targetChildIds: 1 });
QuizSchema.plugin(auditPlugin);
