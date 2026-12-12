import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../common/http-error';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import type { UpdateAssignmentDto } from '../dto/workspace.dto';
import { SubmissionStatus } from '../schemas/assignment-submission.schema';
import { ReminderService } from '../../reminders/reminder.service';
import { WorkspaceDomain } from './workspace-domain';

/** Assignments, homework submissions and teacher review. */
export class HomeworkService extends WorkspaceDomain {
  private readonly reminders = new ReminderService(this.email);

  async createAssignment(
    user: AuthenticatedUser,
    input: {
      courseId: string;
      lessonId?: string;
      targetChildIds?: string[];
      title: string;
      instructions: string;
      maxScore?: number;
      dueAt?: string;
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
    if (input.isTemplate) {
      // Prepared homework belongs to a class and goes to a student only when it is assigned.
      if (!lessonId)
        throw new BadRequestException('Choose the class this homework is for');
      return this.assignments.create({
        teacherId,
        courseId,
        lessonId,
        targetChildIds: [],
        isTargeted: false,
        isTemplate: true,
        title: input.title,
        instructions: input.instructions,
        maxScore: input.maxScore ?? 100,
      });
    }
    const targetChildIds = [...new Set(input.targetChildIds ?? [])].map((id) =>
      this.objectId(id, 'targetChildId'),
    );
    if (targetChildIds.length > 0) {
      const [eligibleEnrollments, activeLinks] = await Promise.all([
        this.enrollments.countDocuments({
          teacherId,
          courseId,
          childId: { $in: targetChildIds },
          isActive: true,
        }),
        this.teacherStudents.countDocuments({
          teacherId,
          childId: { $in: targetChildIds },
          isActive: true,
        }),
      ]);
      if (
        eligibleEnrollments !== targetChildIds.length ||
        activeLinks !== targetChildIds.length
      ) {
        throw new NotFoundException(
          'One or more target students are not enrolled in this course',
        );
      }
    }
    const assignment = await this.assignments.create({
      teacherId,
      courseId,
      lessonId,
      targetChildIds,
      isTargeted: targetChildIds.length > 0,
      title: input.title,
      instructions: input.instructions,
      maxScore: input.maxScore ?? 100,
      dueAt: input.dueAt ? this.date(input.dueAt, 'dueAt') : undefined,
    });
    // Email parents in the background; a failed email never fails the request.
    this.reminders
      .notifyAssignmentPosted(assignment._id)
      .catch((error: unknown) =>
        console.error('New homework email failed', error),
      );
    return assignment;
  }

  async listTeacherAssignments(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.assignments
      .find({ teacherId, isActive: true, isTemplate: { $ne: true } })
      .select(
        '_id courseId lessonId targetChildIds title instructions maxScore dueAt createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'courseId', select: 'title' })
      .populate({ path: 'lessonId', select: 'title' })
      .lean()
      .exec();
  }

  async listParentHomework(
    user: AuthenticatedUser,
    childIdValue?: string,
    status?: SubmissionStatus | 'PENDING',
  ) {
    if (
      status !== undefined &&
      status !== 'PENDING' &&
      !Object.values(SubmissionStatus).includes(status)
    ) {
      throw new BadRequestException(
        'status must be PENDING, SUBMITTED, or EVALUATED',
      );
    }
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
    if (children.length === 0) return [];
    const childIds = children.map((child) => child._id);
    const enrollments = await this.enrollments
      .find({ childId: { $in: childIds }, isActive: true })
      .select('childId courseId')
      .lean()
      .exec();
    if (enrollments.length === 0) return [];
    const courseIds = [
      ...new Set(enrollments.map((entry) => entry.courseId.toString())),
    ].map((id) => id);
    const assignments = await this.assignments
      .find({
        courseId: { $in: courseIds },
        isActive: true,
        isTemplate: { $ne: true },
        $or: [{ isTargeted: false }, { targetChildIds: { $in: childIds } }],
      })
      .select(
        '_id teacherId courseId lessonId targetChildIds isTargeted title instructions maxScore dueAt',
      )
      .sort({ dueAt: 1, createdAt: -1 })
      .limit(500)
      .populate({ path: 'courseId', select: 'title' })
      .populate({ path: 'lessonId', select: 'title' })
      .lean()
      .exec();
    if (!assignments.length) return [];
    const submissions = await this.submissions
      .find({
        childId: { $in: childIds },
        assignmentId: { $in: assignments.map((assignment) => assignment._id) },
      })
      .select(
        'assignmentId childId answer status score feedback submittedAt evaluatedAt',
      )
      .lean()
      .exec();

    const enrolledCoursesByChild = new Map<string, Set<string>>();
    for (const enrollment of enrollments) {
      const key = enrollment.childId.toString();
      const courseSet = enrolledCoursesByChild.get(key) ?? new Set<string>();
      courseSet.add(enrollment.courseId.toString());
      enrolledCoursesByChild.set(key, courseSet);
    }
    const submissionByKey = new Map(
      submissions.map((submission) => [
        `${submission.assignmentId.toString()}:${submission.childId.toString()}`,
        submission,
      ]),
    );

    return children.flatMap((child) =>
      assignments.flatMap((assignment) => {
        if (
          !enrolledCoursesByChild
            .get(child._id.toString())
            ?.has(
              (assignment.courseId as unknown as { _id?: string })._id ??
                String(assignment.courseId),
            )
        ) {
          return [];
        }
        if (
          assignment.isTargeted &&
          !assignment.targetChildIds.some(
            (targetId) => targetId.toString() === child._id.toString(),
          )
        ) {
          return [];
        }
        const submission = submissionByKey.get(
          `${assignment._id.toString()}:${child._id.toString()}`,
        );
        if (
          status &&
          (status === 'PENDING'
            ? Boolean(submission)
            : submission?.status !== status)
        ) {
          return [];
        }
        return [
          {
            child: {
              id: child._id,
              firstName: child.firstName,
              lastName: child.lastName,
            },
            assignment,
            status: submission?.status ?? 'PENDING',
            submission: submission ?? null,
          },
        ];
      }),
    );
  }

  async submitParentHomework(
    user: AuthenticatedUser,
    assignmentIdValue: string,
    childIdValue: string,
    answer: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const assignmentId = this.objectId(assignmentIdValue, 'assignmentId');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const assignment = await this.assignments
      .findOne({
        _id: assignmentId,
        isActive: true,
        isTemplate: { $ne: true },
      })
      .lean()
      .exec();
    if (!assignment) throw new NotFoundException('Assignment not found');
    const enrollment = await this.enrollments
      .findOne({
        childId,
        courseId: assignment.courseId,
        teacherId: assignment.teacherId,
        isActive: true,
      })
      .lean()
      .exec();
    if (
      !enrollment ||
      (assignment.isTargeted &&
        !assignment.targetChildIds.some(
          (targetId) => targetId.toString() === childId.toString(),
        ))
    ) {
      throw new NotFoundException('Assignment not found');
    }

    const existing = await this.submissions.findOne({ assignmentId, childId });
    if (existing?.status === SubmissionStatus.EVALUATED) {
      throw new ConflictException('This submission has already been evaluated');
    }
    if (existing) {
      return this.submissions
        .findOneAndUpdate(
          { _id: existing._id, status: SubmissionStatus.SUBMITTED },
          { $set: { answer, submittedBy: parentId, submittedAt: new Date() } },
          { new: true, runValidators: true },
        )
        .lean()
        .exec();
    }
    try {
      return await this.submissions.create({
        assignmentId,
        teacherId: assignment.teacherId,
        childId,
        submittedBy: parentId,
        answer,
        status: SubmissionStatus.SUBMITTED,
      });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException(
          'A submission already exists for this student',
        );
      }
      throw error;
    }
  }

  async listTeacherReviewWork(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) return [];
    return this.submissions
      .find({
        teacherId,
        childId: { $in: childIds },
        status: SubmissionStatus.SUBMITTED,
      })
      .select('_id assignmentId childId answer status submittedAt')
      .sort({ submittedAt: 1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'assignmentId', select: 'title courseId maxScore' })
      .populate({ path: 'childId', select: 'firstName lastName' })
      .lean()
      .exec();
  }

  async evaluateSubmission(
    user: AuthenticatedUser,
    submissionIdValue: string,
    score: number,
    feedback: string,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const submissionId = this.objectId(submissionIdValue, 'submissionId');
    const submission = await this.submissions
      .findOne({ _id: submissionId, teacherId })
      .select('assignmentId status')
      .lean()
      .exec();
    if (!submission) throw new NotFoundException('Submission not found');
    await this.requireTeacherChild(teacherId, submission.childId);
    if (submission.status !== SubmissionStatus.SUBMITTED) {
      throw new ConflictException('Submission has already been evaluated');
    }
    const assignment = await this.assignments
      .findOne({ _id: submission.assignmentId, teacherId })
      .select('maxScore')
      .lean()
      .exec();
    if (!assignment) throw new NotFoundException('Assignment not found');
    if (score > assignment.maxScore) {
      throw new BadRequestException(
        `score cannot exceed ${assignment.maxScore}`,
      );
    }
    const updated = await this.submissions
      .findOneAndUpdate(
        { _id: submissionId, teacherId, status: SubmissionStatus.SUBMITTED },
        {
          $set: {
            score,
            feedback,
            status: SubmissionStatus.EVALUATED,
            evaluatedAt: new Date(),
          },
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated)
      throw new ConflictException('Submission changed concurrently');
    return updated;
  }

  async updateAssignment(
    user: AuthenticatedUser,
    assignmentIdValue: string,
    input: UpdateAssignmentDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const assignmentId = this.objectId(assignmentIdValue, 'assignmentId');
    const assignment = await this.assignments
      .findOne({ _id: assignmentId, teacherId, isActive: true })
      .select('_id')
      .lean()
      .exec();
    if (!assignment) throw new NotFoundException('Assignment not found');
    if (input.maxScore !== undefined) {
      const overScored = await this.submissions.countDocuments({
        assignmentId,
        teacherId,
        status: SubmissionStatus.EVALUATED,
        score: { $gt: input.maxScore },
      });
      if (overScored > 0) {
        throw new BadRequestException(
          'maxScore cannot be lower than a score already given for this assignment',
        );
      }
    }
    const { dueAt, ...fields } = input;
    const set: Record<string, unknown> = { ...fields };
    const unset: Record<string, ''> = {};
    if (dueAt === null) unset.dueAt = '';
    else if (dueAt !== undefined) set.dueAt = this.date(dueAt, 'dueAt');
    const updated = await this.assignments
      .findOneAndUpdate(
        { _id: assignmentId, teacherId, isActive: true },
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Assignment not found');
    return updated;
  }

  /** Hides the assignment from learners. Submissions and grades are kept. */
  async deleteAssignment(user: AuthenticatedUser, assignmentIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const assignmentId = this.objectId(assignmentIdValue, 'assignmentId');
    const result = await this.assignments.updateOne(
      { _id: assignmentId, teacherId, isActive: true },
      { $set: { isActive: false } },
    );
    if (result.matchedCount === 0) {
      throw new NotFoundException('Assignment not found');
    }
    return { success: true };
  }
}
