import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../common/http-error';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import type { UpdateQuizDto } from '../dto/workspace.dto';
import { WorkspaceDomain } from './workspace-domain';

/** Quizzes and quiz attempts. */
export class QuizzesService extends WorkspaceDomain {
  async createQuiz(
    user: AuthenticatedUser,
    input: {
      courseId: string;
      lessonId?: string;
      title: string;
      questions: Array<{
        prompt: string;
        choices: string[];
        correctChoice: number;
        points?: number;
      }>;
      isTemplate?: boolean;
    },
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(input.courseId, 'courseId');
    await this.requireTeacherCourse(teacherId, courseId);
    const lessonId = input.lessonId
      ? this.objectId(input.lessonId, 'lessonId')
      : undefined;
    if (lessonId)
      await this.requireLessonInCourse(teacherId, courseId, lessonId);
    for (const question of input.questions) {
      if (question.correctChoice >= question.choices.length) {
        throw new BadRequestException(
          'correctChoice must refer to an existing question choice',
        );
      }
    }
    if (input.isTemplate && !lessonId)
      throw new BadRequestException('Choose the class this assessment is for');
    return this.quizzes.create({
      teacherId,
      courseId,
      lessonId,
      isTemplate: Boolean(input.isTemplate),
      title: input.title,
      questions: input.questions.map((question) => ({
        ...question,
        points: question.points ?? 1,
      })),
    });
  }

  async listTeacherQuizzes(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    // Copies assigned from a class are not listed: the prepared one they came from is.
    return this.quizzes
      .find({ teacherId, isActive: true, sourceTemplateId: { $exists: false } })
      .select(
        '_id courseId lessonId title questions isActive isTemplate createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'courseId', select: 'title' })
      .populate({ path: 'lessonId', select: 'title' })
      .lean()
      .exec();
  }

  async listParentQuizzes(user: AuthenticatedUser, childIdValue?: string) {
    const parentId = this.objectId(user.id, 'user id');
    const children = childIdValue
      ? [
          await this.requireParentChild(
            parentId,
            this.objectId(childIdValue, 'childId'),
          ),
        ]
      : await this.children
          .find({ parentId, isArchived: false })
          .select('_id firstName lastName')
          .lean()
          .exec();
    if (!children.length) return [];
    const childIds = children.map((child) => child._id);
    const enrollments = await this.enrollments
      .find({ childId: { $in: childIds }, isActive: true })
      .select('childId courseId')
      .lean()
      .exec();
    const courseIds = [
      ...new Set(enrollments.map((entry) => entry.courseId.toString())),
    ].map((id) => id);
    if (!courseIds.length) return [];
    const [quizzes, courses] = await Promise.all([
      this.quizzes
        .find({
          ...this.visibleQuizFilter(childIds),
          courseId: { $in: courseIds },
        })
        .select(
          '_id teacherId courseId lessonId title questions isTargeted targetChildIds dueAt createdAt',
        )
        .sort({ createdAt: -1 })
        .limit(500)
        .lean()
        .exec(),
      this.courses
        .find({ _id: { $in: courseIds }, isActive: true })
        .select('_id title')
        .lean()
        .exec(),
    ]);
    if (!quizzes.length) return [];
    const attempts = await this.quizAttempts
      .find({
        childId: { $in: childIds },
        quizId: { $in: quizzes.map((quiz) => quiz._id) },
      })
      .select('quizId childId score maxScore submittedAt')
      .lean()
      .exec();
    const courseById = new Map(
      courses.map((course) => [course._id.toString(), course]),
    );
    const attemptByKey = new Map(
      attempts.map((attempt) => [
        `${attempt.quizId.toString()}:${attempt.childId.toString()}`,
        attempt,
      ]),
    );
    const enrolledByChild = new Map<string, Set<string>>();
    for (const enrollment of enrollments) {
      const key = enrollment.childId.toString();
      const set = enrolledByChild.get(key) ?? new Set<string>();
      set.add(enrollment.courseId.toString());
      enrolledByChild.set(key, set);
    }
    return children.flatMap((child) =>
      quizzes.flatMap((quiz) => {
        const courseId = quiz.courseId.toString();
        if (!enrolledByChild.get(child._id.toString())?.has(courseId))
          return [];
        if (!this.quizIsForChild(quiz, child._id.toString())) return [];
        const course = courseById.get(courseId);
        if (!course) return [];
        const attempt = attemptByKey.get(
          `${quiz._id.toString()}:${child._id.toString()}`,
        );
        return [
          {
            child: {
              id: child._id,
              firstName: child.firstName,
              lastName: child.lastName,
            },
            quiz: {
              id: quiz._id,
              title: quiz.title,
              dueAt: quiz.dueAt,
              course: { id: course._id, title: course.title },
              questions: attempt
                ? undefined
                : quiz.questions.map(({ _id, prompt, choices, points }) => ({
                    id: _id,
                    prompt,
                    choices,
                    points,
                  })),
            },
            result: attempt
              ? {
                  score: attempt.score,
                  maxScore: attempt.maxScore,
                  submittedAt: attempt.submittedAt,
                }
              : null,
          },
        ];
      }),
    );
  }

  async submitQuizAttempt(
    user: AuthenticatedUser,
    quizIdValue: string,
    childIdValue: string,
    answersInput: Array<{ questionId: string; selectedChoice: number }>,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const quizId = this.objectId(quizIdValue, 'quizId');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const quiz = await this.quizzes
      .findOne({ _id: quizId, isActive: true, isTemplate: { $ne: true } })
      .lean()
      .exec();
    if (!quiz || !this.quizIsForChild(quiz, childId.toString()))
      throw new NotFoundException('Quiz not found');
    const enrollment = await this.enrollments
      .findOne({
        childId,
        courseId: quiz.courseId,
        teacherId: quiz.teacherId,
        isActive: true,
      })
      .lean()
      .exec();
    if (!enrollment) throw new NotFoundException('Quiz not found');
    if (answersInput.length !== quiz.questions.length) {
      throw new BadRequestException(
        'Answer every quiz question before submitting',
      );
    }
    const answerById = new Map<string, number>();
    for (const answer of answersInput) {
      const questionId = this.objectId(
        answer.questionId,
        'questionId',
      ).toString();
      if (answerById.has(questionId)) {
        throw new BadRequestException('A question can only be answered once');
      }
      answerById.set(questionId, answer.selectedChoice);
    }
    let score = 0;
    let maxScore = 0;
    const answers = quiz.questions.map((question) => {
      const selectedChoice = answerById.get(question._id.toString());
      if (
        selectedChoice === undefined ||
        selectedChoice < 0 ||
        selectedChoice >= question.choices.length
      ) {
        throw new BadRequestException('Quiz answer is missing or invalid');
      }
      maxScore += question.points;
      if (selectedChoice === question.correctChoice) score += question.points;
      return { questionId: question._id, selectedChoice };
    });
    try {
      const [attempt] = await this.quizAttempts.create([
        {
          quizId,
          teacherId: quiz.teacherId,
          childId,
          submittedBy: parentId,
          answers,
          score,
          maxScore,
        },
      ]);
      return {
        id: attempt._id,
        score,
        maxScore,
        submittedAt: attempt.submittedAt,
      };
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('This quiz has already been submitted');
      }
      throw error;
    }
  }

  async updateQuiz(
    user: AuthenticatedUser,
    quizIdValue: string,
    input: UpdateQuizDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const quizId = this.objectId(quizIdValue, 'quizId');
    const quiz = await this.quizzes
      .findOne({ _id: quizId, teacherId, isActive: true })
      .select('_id')
      .lean()
      .exec();
    if (!quiz) throw new NotFoundException('Quiz not found');
    const set: Record<string, unknown> = {};
    if (input.title !== undefined) set.title = input.title;
    if (input.questions !== undefined) {
      // Changing questions after learners have answered would make their saved
      // scores wrong, so only the title can change from then on.
      const attempts = await this.quizAttempts.countDocuments({ quizId });
      if (attempts > 0) {
        throw new ConflictException(
          'Learners have already taken this quiz, so its questions can no longer change. Create a new quiz instead.',
        );
      }
      for (const question of input.questions) {
        if (question.correctChoice >= question.choices.length) {
          throw new BadRequestException(
            'correctChoice must refer to an existing question choice',
          );
        }
      }
      set.questions = input.questions.map((question) => ({
        ...question,
        points: question.points ?? 1,
      }));
    }
    const updated = await this.quizzes
      .findOneAndUpdate(
        { _id: quizId, teacherId, isActive: true },
        { $set: set },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Quiz not found');
    return updated;
  }

  /** Hides the quiz from learners. Past attempts and scores are kept. */
  async deleteQuiz(user: AuthenticatedUser, quizIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const quizId = this.objectId(quizIdValue, 'quizId');
    const result = await this.quizzes.updateOne(
      { _id: quizId, teacherId, isActive: true },
      { $set: { isActive: false } },
    );
    if (result.matchedCount === 0) {
      throw new NotFoundException('Quiz not found');
    }
    return { success: true };
  }
}
