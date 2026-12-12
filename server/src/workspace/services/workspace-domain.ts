import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../common/http-error';
import { ClientSession, Connection } from 'mongoose';
import { isUuid } from '../../common/uuid';
import {
  UserModel,
  TeacherModel,
  ChildModel,
  CourseModel,
  CourseEnrollmentModel,
  CourseModuleModel,
  LessonModel,
  LessonResourceModel,
  TeacherStudentModel,
  ClassSessionModel,
  AvailabilitySlotModel,
  AssignmentModel,
  AssignmentSubmissionModel,
  QuizModel,
  QuizAttemptModel,
  InvoiceModel,
  ClassPaymentModel,
  AnnouncementModel,
} from '../../db/models';
import { ClassSessionStatus } from '../schemas/class-session.schema';
import { S3Storage } from '../../storage/s3-storage';
import { SendGridEmailService } from '../../email/sendgrid-email.service';
import type { Id, QuerySession, DateRange } from './workspace-time';

/**
 * Shared state and guards for every workspace domain service: model handles,
 * the S3/SendGrid clients, transactions, id/date parsing and ownership checks.
 */
export abstract class WorkspaceDomain {
  protected readonly users = UserModel;
  protected readonly teachers = TeacherModel;
  protected readonly children = ChildModel;
  protected readonly courses = CourseModel;
  protected readonly enrollments = CourseEnrollmentModel;
  protected readonly modules = CourseModuleModel;
  protected readonly lessons = LessonModel;
  protected readonly resources = LessonResourceModel;
  protected readonly teacherStudents = TeacherStudentModel;
  protected readonly classSessions = ClassSessionModel;
  protected readonly availability = AvailabilitySlotModel;
  protected readonly assignments = AssignmentModel;
  protected readonly submissions = AssignmentSubmissionModel;
  protected readonly quizzes = QuizModel;
  protected readonly quizAttempts = QuizAttemptModel;
  protected readonly invoices = InvoiceModel;
  protected readonly classPayments = ClassPaymentModel;
  protected readonly announcements = AnnouncementModel;

  constructor(
    protected readonly connection: Connection,
    protected readonly storage: S3Storage,
    protected readonly email: SendGridEmailService,
  ) {}

  protected objectId(value: string, field = 'id'): Id {
    if (!isUuid(value)) {
      throw new BadRequestException(`${field} must be a valid id`);
    }
    return value;
  }

  protected assertMeetingUrl(value: string): void {
    if (
      !/^https:\/\/([\w-]+\.)*(zoom\.us|zoom\.com|meet\.google\.com)\//.test(
        value,
      )
    ) {
      throw new BadRequestException(
        'meetingUrl must be a Google Meet or Zoom HTTPS link',
      );
    }
  }

  protected async inTransaction<T>(
    work: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.connection.startSession();
    try {
      let result: T | undefined;
      await session.withTransaction(async () => {
        result = await work(session);
      });
      if (result === undefined) {
        throw new Error('MongoDB transaction completed without a result');
      }
      return result;
    } finally {
      await session.endSession();
    }
  }

  protected date(value: string, field: string): Date {
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) {
      throw new BadRequestException(`${field} must be a valid date`);
    }
    return parsed;
  }

  protected rangeFilter(range: DateRange, field = 'scheduledAt') {
    const bounds: Record<string, Date> = {};
    if (range.from) bounds.$gte = range.from;
    if (range.to) bounds.$lt = range.to;
    return Object.keys(bounds).length ? { [field]: bounds } : {};
  }

  protected assertRange(range: DateRange): void {
    if (range.from && range.to && range.from >= range.to) {
      throw new BadRequestException('"from" must be earlier than "to"');
    }
    if (
      range.from &&
      range.to &&
      range.to.getTime() - range.from.getTime() > 93 * 24 * 60 * 60 * 1_000
    ) {
      throw new BadRequestException('Date ranges cannot exceed 93 days');
    }
  }

  protected async requireParentChild(
    parentId: Id,
    childId: Id,
    options: QuerySession = {},
  ) {
    const child = await this.children
      .findOne({ _id: childId, parentId, isArchived: false })
      .select('_id parentId firstName lastName dateOfBirth isArchived')
      .session(options.session ?? null)
      .lean()
      .exec();
    if (!child) throw new NotFoundException('Student not found');
    return child;
  }

  protected async requireTeacherChild(
    teacherId: Id,
    childId: Id,
    options: QuerySession = {},
  ) {
    const [link, child] = await Promise.all([
      this.teacherStudents
        .exists({ teacherId, childId, isActive: true })
        .session(options.session ?? null),
      this.children
        .findOne({ _id: childId, isArchived: false })
        .select('_id parentId firstName lastName dateOfBirth isArchived')
        .session(options.session ?? null)
        .lean()
        .exec(),
    ]);
    if (!link || !child) throw new NotFoundException('Student not found');
    return child;
  }

  protected async requireTeacherCourse(
    teacherId: Id,
    courseId: Id,
    options: QuerySession = {},
  ) {
    const course = await this.courses
      .findOne({ _id: courseId, teacherId })
      .session(options.session ?? null)
      .lean()
      .exec();
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  protected async requireParentEnrollment(
    parentId: Id,
    childId: Id,
    courseId: Id,
  ) {
    await this.requireParentChild(parentId, childId);
    const enrollment = await this.enrollments
      .findOne({ childId, courseId, isActive: true })
      .lean()
      .exec();
    if (!enrollment) throw new NotFoundException('Course enrollment not found');
    const activeTeacherLink = await this.teacherStudents.exists({
      teacherId: enrollment.teacherId,
      childId,
      isActive: true,
    });
    if (!activeTeacherLink) {
      throw new NotFoundException('Course enrollment not found');
    }
    const course = await this.courses
      .findOne({
        _id: courseId,
        teacherId: enrollment.teacherId,
        isActive: true,
      })
      .select('_id title description teacherId classCount')
      .lean()
      .exec();
    if (!course) throw new NotFoundException('Course not found');
    return { enrollment, course };
  }

  protected async courseLessonCount(courseId: Id): Promise<number> {
    const modules = await this.modules
      .find({ courseId })
      .select('_id')
      .lean()
      .exec();
    if (modules.length === 0) return 0;
    return this.lessons.countDocuments({
      moduleId: { $in: modules.map((module) => module._id) },
    });
  }

  protected async activeTeacherChildIds(teacherId: Id): Promise<Id[]> {
    const links = await this.teacherStudents
      .find({ teacherId, isActive: true })
      .select('childId')
      .lean()
      .exec();
    return links.map((link) => link.childId);
  }

  protected async countParentPendingHomework(
    parentId: Id,
    childIds: Id[],
  ): Promise<number> {
    const enrollments = await this.enrollments
      .find({ childId: { $in: childIds }, isActive: true })
      .select('childId courseId')
      .lean()
      .exec();
    if (enrollments.length === 0) return 0;
    const courseIds = [
      ...new Set(enrollments.map((item) => item.courseId.toString())),
    ].map((id) => id);
    const assignments = await this.assignments
      .find({
        courseId: { $in: courseIds },
        isActive: true,
        isTemplate: { $ne: true },
        $or: [{ isTargeted: false }, { targetChildIds: { $in: childIds } }],
      })
      .select('_id courseId targetChildIds isTargeted')
      .lean()
      .exec();
    if (assignments.length === 0) return 0;
    const enrollmentByChild = new Map<string, Set<string>>();
    for (const enrollment of enrollments) {
      const childId = enrollment.childId.toString();
      const courseIdsForChild =
        enrollmentByChild.get(childId) ?? new Set<string>();
      courseIdsForChild.add(enrollment.courseId.toString());
      enrollmentByChild.set(childId, courseIdsForChild);
    }
    let eligibleCount = 0;
    for (const childId of childIds) {
      const courses = enrollmentByChild.get(childId.toString());
      if (!courses) continue;
      eligibleCount += assignments.filter(
        (assignment) =>
          courses.has(assignment.courseId.toString()) &&
          (!assignment.isTargeted ||
            assignment.targetChildIds.some((targetId) => targetId === childId)),
      ).length;
    }
    const submittedPairs = await this.submissions
      .find({
        submittedBy: parentId,
        childId: { $in: childIds },
        assignmentId: { $in: assignments.map((item) => item._id) },
      })
      .select('assignmentId childId')
      .lean()
      .exec();
    return Math.max(0, eligibleCount - submittedPairs.length);
  }

  protected assertFutureTime(time: Date): void {
    if (time.getTime() <= Date.now()) {
      throw new BadRequestException('Class time must be in the future');
    }
  }

  protected async assertNoClassOverlap(
    teacherId: Id,
    childId: Id,
    startsAt: Date,
    durationMinutes: number,
    excludeClassId?: Id,
  ): Promise<void> {
    const endsAt = startsAt.getTime() + durationMinutes * 60_000;
    const lookback = new Date(startsAt.getTime() - 240 * 60_000);
    const windowEnd = new Date(
      startsAt.getTime() + Math.max(durationMinutes, 60) * 60_000,
    );
    const exclude = excludeClassId ? { _id: { $ne: excludeClassId } } : {};
    const [teacherBusy, childBusy] = await Promise.all([
      this.classSessions
        .find({
          teacherId,
          status: ClassSessionStatus.SCHEDULED,
          scheduledAt: { $gte: lookback, $lt: windowEnd },
          ...exclude,
        })
        .select('scheduledAt durationMinutes')
        .lean()
        .exec(),
      this.classSessions
        .find({
          childId,
          status: ClassSessionStatus.SCHEDULED,
          scheduledAt: { $gte: lookback, $lt: windowEnd },
          ...exclude,
        })
        .select('scheduledAt durationMinutes')
        .lean()
        .exec(),
    ]);
    const overlaps = (
      sessions: Array<{ scheduledAt: Date; durationMinutes: number }>,
    ) =>
      sessions.some((session) => {
        const existingStart = new Date(session.scheduledAt).getTime();
        const existingEnd = existingStart + session.durationMinutes * 60_000;
        return (
          Math.abs(existingStart - startsAt.getTime()) < 60 * 60_000 ||
          (existingStart < endsAt && existingEnd > startsAt.getTime())
        );
      });
    if (overlaps(teacherBusy)) {
      throw new ConflictException('Teacher is already booked at that time');
    }
    if (overlaps(childBusy)) {
      throw new ConflictException('Student is already booked at that time');
    }
  }

  protected async requireLessonInCourse(
    teacherId: Id,
    courseId: Id,
    lessonId: Id,
    options: QuerySession = {},
  ) {
    await this.requireTeacherCourse(teacherId, courseId, options);
    const modules = await this.modules
      .find({ courseId })
      .select('_id')
      .session(options.session ?? null)
      .lean()
      .exec();
    const lesson = await this.lessons
      .findOne({
        _id: lessonId,
        moduleId: { $in: modules.map((module) => module._id) },
      })
      .session(options.session ?? null)
      .lean()
      .exec();
    if (!lesson) throw new NotFoundException('Lesson not found');
    return lesson;
  }

  /** Quizzes a parent may see: not prepared-only ones, and targeted ones only for their children. */
  protected visibleQuizFilter(childIds: string[]) {
    return {
      isActive: true,
      isTemplate: { $ne: true },
      $or: [
        { isTargeted: { $ne: true } },
        { targetChildIds: { $in: childIds } },
      ],
    };
  }

  protected quizIsForChild(
    quiz: { isTargeted?: boolean; targetChildIds?: string[] },
    childId: string,
  ): boolean {
    return (
      !quiz.isTargeted ||
      (quiz.targetChildIds ?? []).some((id) => id.toString() === childId)
    );
  }

  protected isDuplicateKey(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }

  protected async getParentAnnouncements(childIds: Id[]) {
    const [links, enrollments] = await Promise.all([
      this.teacherStudents
        .find({ childId: { $in: childIds }, isActive: true })
        .select('teacherId childId')
        .lean()
        .exec(),
      this.enrollments
        .find({ childId: { $in: childIds }, isActive: true })
        .select('teacherId courseId childId')
        .lean()
        .exec(),
    ]);
    const teacherIds = [
      ...new Set(links.map((link) => link.teacherId.toString())),
    ].map((id) => id);
    const courseIds = [
      ...new Set(enrollments.map((entry) => entry.courseId.toString())),
    ].map((id) => id);
    if (!teacherIds.length) return [];
    const announcements = await this.announcements
      .find({
        teacherId: { $in: teacherIds },
        isPublished: true,
        $or: [{ isTargeted: false }, { targetChildIds: { $in: childIds } }],
        $and: [
          {
            $or: [
              { courseId: { $exists: false } },
              { courseId: { $in: courseIds } },
            ],
          },
        ],
      })
      .select('_id teacherId courseId targetChildIds title message publishedAt')
      .sort({ publishedAt: -1 })
      .limit(20)
      .populate({ path: 'teacherId', select: 'name' })
      .populate({ path: 'courseId', select: 'title' })
      .lean()
      .exec();
    return announcements.filter((announcement) => {
      if (!announcement.courseId) return true;
      const courseId = String(
        typeof announcement.courseId === 'object' &&
          '_id' in (announcement.courseId as object)
          ? (announcement.courseId as unknown as { _id: string })._id
          : announcement.courseId,
      );
      return enrollments.some(
        (enrollment) =>
          enrollment.courseId.toString() === courseId &&
          enrollment.childId &&
          childIds.some((childId) => childId === enrollment.childId),
      );
    });
  }
}
