import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../common/http-error';
import { isUuid } from '../common/uuid';
import {
  AssignmentModel,
  CourseEnrollmentModel,
  LessonModel,
  QuizModel,
} from '../db/models';

/**
 * Homework and assessments (quizzes) a teacher prepares for a class (a lesson) ahead of time. They are
 * templates: parents never see them. At the end of a live class the teacher picks one, and assigning it
 * makes a copy that goes to that class's child only, so the same template can be used for every student.
 */
export type WorkKind = 'HOMEWORK' | 'ASSESSMENT';

export interface PreparedWorkItem {
  kind: WorkKind;
  id: string;
  title: string;
  lessonId: string | null;
  lessonTitle: string | null;
  instructions?: string;
  maxScore?: number;
  questionCount?: number;
  /** When it was already assigned to the child asked about (see `listPreparedWork`). */
  assignedAt: Date | null;
}

const MAX_TEMPLATES = 300;

function requireId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isUuid(value)) {
    throw new BadRequestException(`${field} must be a valid id`);
  }
  return value;
}

export function parseWorkKind(value: unknown): WorkKind {
  if (value === 'HOMEWORK' || value === 'ASSESSMENT') return value;
  throw new BadRequestException('kind must be HOMEWORK or ASSESSMENT');
}

/** A due date for assigned work: optional, and never in the past. */
export function parseDueAt(value: unknown, now = new Date()): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = typeof value === 'string' ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) {
    throw new BadRequestException('dueAt must be a date');
  }
  if (date.getTime() < now.getTime() - 60_000) {
    throw new BadRequestException('The due date has already passed');
  }
  return date;
}

/**
 * The teacher's prepared work for a course, or for one lesson of it. With `childId`, each item says
 * whether it was already assigned to that child.
 */
export async function listPreparedWork(input: {
  teacherId: string;
  courseId?: string;
  lessonId?: string;
  childId?: string;
}): Promise<PreparedWorkItem[]> {
  const filter: Record<string, unknown> = {
    teacherId: input.teacherId,
    isTemplate: true,
    isActive: true,
  };
  if (input.courseId) filter.courseId = input.courseId;
  if (input.lessonId) filter.lessonId = input.lessonId;
  const [homework, quizzes] = await Promise.all([
    AssignmentModel.find(filter)
      .select('_id lessonId title instructions maxScore createdAt')
      .sort({ createdAt: 1 })
      .limit(MAX_TEMPLATES)
      .lean()
      .exec(),
    QuizModel.find(filter)
      .select('_id lessonId title questions createdAt')
      .sort({ createdAt: 1 })
      .limit(MAX_TEMPLATES)
      .lean()
      .exec(),
  ]);
  const lessonIds = [
    ...new Set(
      [...homework, ...quizzes]
        .map((item) => item.lessonId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const templateIds = [...homework, ...quizzes].map((item) => String(item._id));
  const [lessons, assignedHomework, assignedQuizzes] = await Promise.all([
    lessonIds.length
      ? LessonModel.find({ _id: { $in: lessonIds } })
          .select('_id title')
          .lean()
          .exec()
      : [],
    input.childId && templateIds.length
      ? AssignmentModel.find({
          sourceTemplateId: { $in: templateIds },
          targetChildIds: input.childId,
          isActive: true,
        })
          .select('sourceTemplateId createdAt')
          .lean()
          .exec()
      : [],
    input.childId && templateIds.length
      ? QuizModel.find({
          sourceTemplateId: { $in: templateIds },
          targetChildIds: input.childId,
          isActive: true,
        })
          .select('sourceTemplateId createdAt')
          .lean()
          .exec()
      : [],
  ]);
  const lessonTitle = new Map<string, string>(
    (lessons as Array<{ _id: unknown; title: string }>).map(
      (lesson): [string, string] => [String(lesson._id), lesson.title],
    ),
  );
  const assignedAt = new Map<string, Date>();
  for (const copy of [...assignedHomework, ...assignedQuizzes]) {
    if (copy.sourceTemplateId)
      assignedAt.set(String(copy.sourceTemplateId), copy.createdAt);
  }
  const lessonOf = (id?: string) => ({
    lessonId: id ?? null,
    lessonTitle: id ? (lessonTitle.get(id) ?? null) : null,
  });
  return [
    ...homework.map((item) => ({
      kind: 'HOMEWORK' as const,
      id: String(item._id),
      title: item.title,
      ...lessonOf(item.lessonId),
      instructions: item.instructions,
      maxScore: item.maxScore,
      assignedAt: assignedAt.get(String(item._id)) ?? null,
    })),
    ...quizzes.map((item) => ({
      kind: 'ASSESSMENT' as const,
      id: String(item._id),
      title: item.title,
      ...lessonOf(item.lessonId),
      questionCount: item.questions.length,
      assignedAt: assignedAt.get(String(item._id)) ?? null,
    })),
  ];
}

/** Gives a prepared homework or assessment to the class's child, as their own copy. */
export async function assignPreparedWork(input: {
  teacherId: string;
  courseId: string;
  childId: string;
  classSessionId: string;
  kind: WorkKind;
  templateId: unknown;
  dueAt?: Date;
}): Promise<{ kind: WorkKind; id: string; title: string; dueAt: Date | null }> {
  const templateId = requireId(input.templateId, 'templateId');
  const enrolled = await CourseEnrollmentModel.exists({
    teacherId: input.teacherId,
    courseId: input.courseId,
    childId: input.childId,
    isActive: true,
  });
  if (!enrolled) {
    throw new ConflictException(
      'This student is no longer enrolled in the course, so work can’t be assigned',
    );
  }
  const owned = {
    _id: templateId,
    teacherId: input.teacherId,
    courseId: input.courseId,
    isTemplate: true,
    isActive: true,
  };
  const alreadyAssigned = {
    sourceTemplateId: templateId,
    targetChildIds: input.childId,
    isActive: true,
  };
  const copyFields = {
    teacherId: input.teacherId,
    courseId: input.courseId,
    targetChildIds: [input.childId],
    isTargeted: true,
    isTemplate: false,
    sourceTemplateId: templateId,
    classSessionId: input.classSessionId,
    dueAt: input.dueAt,
  };

  if (input.kind === 'HOMEWORK') {
    const template = await AssignmentModel.findOne(owned).lean().exec();
    if (!template) throw new NotFoundException('Homework not found');
    if (await AssignmentModel.exists(alreadyAssigned)) {
      throw new ConflictException(
        'This homework is already assigned to the student',
      );
    }
    const copy = await AssignmentModel.create({
      ...copyFields,
      lessonId: template.lessonId,
      title: template.title,
      instructions: template.instructions,
      maxScore: template.maxScore,
    });
    return {
      kind: 'HOMEWORK',
      id: String(copy._id),
      title: copy.title,
      dueAt: copy.dueAt ?? null,
    };
  }

  const template = await QuizModel.findOne(owned).lean().exec();
  if (!template) throw new NotFoundException('Assessment not found');
  if (await QuizModel.exists(alreadyAssigned)) {
    throw new ConflictException(
      'This assessment is already assigned to the student',
    );
  }
  const copy = await QuizModel.create({
    ...copyFields,
    lessonId: template.lessonId,
    title: template.title,
    questions: template.questions.map(
      ({ prompt, choices, correctChoice, points }) => ({
        prompt,
        choices,
        correctChoice,
        points,
      }),
    ),
  });
  return {
    kind: 'ASSESSMENT',
    id: String(copy._id),
    title: copy.title,
    dueAt: copy.dueAt ?? null,
  };
}

/** Removes a prepared item. Copies already given to students stay with them. */
export async function removePreparedWork(
  teacherId: string,
  kind: WorkKind,
  idValue: unknown,
): Promise<void> {
  const id = requireId(idValue, 'id');
  const filter = { _id: id, teacherId, isTemplate: true, isActive: true };
  const update = { $set: { isActive: false } };
  const result =
    kind === 'HOMEWORK'
      ? await AssignmentModel.updateOne(filter, update).exec()
      : await QuizModel.updateOne(filter, update).exec();
  if (result.matchedCount === 0) {
    throw new NotFoundException(
      kind === 'HOMEWORK' ? 'Homework not found' : 'Assessment not found',
    );
  }
}
