import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../common/http-error';
import { hash } from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { ClientSession, Connection, Types } from 'mongoose';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { UserRole } from '../users/schemas/user.schema';
import { isUuid } from '../common/uuid';
import {
  CreateChildDto,
  CreateCourseDto,
  CreateLessonDto,
  CreateModuleDto,
  CreateResourceDto,
  CreateStudentDto,
  EnrollChildDto,
  UpdateChildDto,
  UpdateCourseDto,
  UpdateAnnouncementDto,
  UpdateAssignmentDto,
  UpdateLessonDto,
  UpdateModuleDto,
  UpdateQuizDto,
  UpdateTeacherProfileDto,
  UploadLessonAssetDto,
} from './dto/workspace.dto';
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
} from '../db/models';
import { SubmissionStatus } from './schemas/assignment-submission.schema';
import { ClassPaymentStatus } from './schemas/class-payment.schema';
import {
  AttendanceStatus,
  ClassSessionStatus,
} from './schemas/class-session.schema';
import { InvoiceStatus } from './schemas/invoice.schema';
import {
  createLessonAssetKey,
  validateLessonAsset,
  type LessonAssetFile,
} from '../storage/lesson-asset';
import { S3Storage } from '../storage/s3-storage';
import {
  EmailDeliveryError,
  SendGridEmailService,
  type StudentRegistrationEmail,
} from '../email/sendgrid-email.service';

type Id = string;
type QuerySession = { session?: ClientSession };

interface DateRange {
  from?: Date;
  to?: Date;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(date);
  } catch {
    throw new BadRequestException('timeZone must be a valid IANA time zone');
  }
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  const weekdays: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    weekday: weekdays[values.weekday],
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date | null {
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = desired;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = zonedParts(new Date(candidate), timeZone);
    const represented = Date.UTC(
      current.year,
      current.month - 1,
      current.day,
      current.hour,
      current.minute,
    );
    const correction = desired - represented;
    if (correction === 0) break;
    candidate += correction;
  }
  const result = new Date(candidate);
  const verify = zonedParts(result, timeZone);
  if (
    verify.year !== year ||
    verify.month !== month ||
    verify.day !== day ||
    verify.hour !== hour ||
    verify.minute !== minute
  ) {
    return null;
  }
  return result;
}

export class WorkspaceService {
  private readonly users = UserModel;
  private readonly teachers = TeacherModel;
  private readonly children = ChildModel;
  private readonly courses = CourseModel;
  private readonly enrollments = CourseEnrollmentModel;
  private readonly modules = CourseModuleModel;
  private readonly lessons = LessonModel;
  private readonly resources = LessonResourceModel;
  private readonly teacherStudents = TeacherStudentModel;
  private readonly classSessions = ClassSessionModel;
  private readonly availability = AvailabilitySlotModel;
  private readonly assignments = AssignmentModel;
  private readonly submissions = AssignmentSubmissionModel;
  private readonly quizzes = QuizModel;
  private readonly quizAttempts = QuizAttemptModel;
  private readonly invoices = InvoiceModel;
  private readonly classPayments = ClassPaymentModel;
  private readonly announcements = AnnouncementModel;
  private readonly storage = new S3Storage();
  private readonly email = new SendGridEmailService();

  constructor(private readonly connection: Connection) {}

  private objectId(value: string, field = 'id'): Id {
    if (!isUuid(value)) {
      throw new BadRequestException(`${field} must be a valid id`);
    }
    return value;
  }

  private assertMeetingUrl(value: string): void {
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

  async getTeacherProfile(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    const profile = await this.teachers
      .findOne({ _id: teacherId, isActive: true })
      .select('name email phone meetingUrl timeZone currency onboardingCompleted')
      .lean()
      .exec();
    if (!profile) throw new NotFoundException('Teacher profile not found');
    return profile;
  }

  async completeTeacherOnboarding(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    const profile = await this.teachers
      .findOneAndUpdate(
        { _id: teacherId, isActive: true },
        { $set: { onboardingCompleted: true } },
        { new: true },
      )
      .select('name email phone meetingUrl timeZone currency onboardingCompleted')
      .lean()
      .exec();
    if (!profile) throw new NotFoundException('Teacher profile not found');
    return profile;
  }

  async updateTeacherProfile(
    user: AuthenticatedUser,
    input: UpdateTeacherProfileDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    this.assertMeetingUrl(input.meetingUrl);
    zonedParts(new Date(), input.timeZone);
    const profile = await this.teachers
      .findOneAndUpdate(
        { _id: teacherId, isActive: true },
        {
          $set: {
            meetingUrl: input.meetingUrl,
            timeZone: input.timeZone,
            ...(input.currency ? { currency: input.currency } : {}),
          },
        },
        { new: true, runValidators: true },
      )
      .select('name email phone meetingUrl timeZone currency onboardingCompleted')
      .lean()
      .exec();
    if (!profile) throw new NotFoundException('Teacher profile not found');
    return profile;
  }

  private async inTransaction<T>(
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

  private date(value: string, field: string): Date {
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) {
      throw new BadRequestException(`${field} must be a valid date`);
    }
    return parsed;
  }

  private rangeFilter(range: DateRange, field = 'scheduledAt') {
    const bounds: Record<string, Date> = {};
    if (range.from) bounds.$gte = range.from;
    if (range.to) bounds.$lt = range.to;
    return Object.keys(bounds).length ? { [field]: bounds } : {};
  }

  private assertRange(range: DateRange): void {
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

  private async requireParentChild(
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

  private async requireTeacherChild(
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

  private async requireTeacherCourse(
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

  private async requireParentEnrollment(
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

  private async courseLessonCount(courseId: Id): Promise<number> {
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

  private async activeTeacherChildIds(teacherId: Id): Promise<Id[]> {
    const links = await this.teacherStudents
      .find({ teacherId, isActive: true })
      .select('childId')
      .lean()
      .exec();
    return links.map((link) => link.childId);
  }

  async teacherOverview(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    const childIds = await this.activeTeacherChildIds(teacherId);
    const now = new Date();
    const [students, upcoming, reviewCount, outstanding, courses] =
      await Promise.all([
        Promise.resolve(childIds.length),
        this.classSessions
          .find({
            teacherId,
            childId: { $in: childIds },
            status: ClassSessionStatus.SCHEDULED,
            scheduledAt: { $gte: now },
          })
          .select(
            'childId courseId number title scheduledAt durationMinutes meetingUrl status',
          )
          .sort({ scheduledAt: 1 })
          .limit(5)
          .populate({ path: 'childId', select: 'firstName lastName' })
          .populate({ path: 'courseId', select: 'title' })
          .populate({ path: 'lessonId', select: 'title' })
          .lean()
          .exec(),
        this.submissions.countDocuments({
          teacherId,
          childId: { $in: childIds },
          status: SubmissionStatus.SUBMITTED,
        }),
        this.classPayments.aggregate<{ amountCents: number }>([
          {
            $match: {
              teacherId,
              childId: { $in: childIds },
              status: ClassPaymentStatus.TO_RECEIVE,
            },
          },
          { $group: { _id: null, amountCents: { $sum: '$amountCents' } } },
        ]),
        this.courses
          .find({ teacherId, isActive: true })
          .select('title description classCount createdAt')
          .sort({ createdAt: -1 })
          .limit(10)
          .lean()
          .exec(),
      ]);

    return {
      stats: {
        students,
        upcomingClasses: upcoming.length,
        toReview: reviewCount,
        outstandingCents: outstanding[0]?.amountCents ?? 0,
      },
      upcoming,
      courses,
    };
  }

  async parentOverview(user: AuthenticatedUser, childIdValue?: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childFilter = childIdValue
      ? {
          parentId,
          isArchived: false,
          _id: this.objectId(childIdValue, 'childId'),
        }
      : { parentId, isArchived: false };
    const children = await this.children
      .find(childFilter)
      .select('_id firstName lastName dateOfBirth')
      .sort({ createdAt: 1 })
      .lean()
      .exec();
    const childIds = children.map((child) => child._id);
    if (childIds.length === 0) {
      return {
        children,
        stats: {
          attendancePercent: 0,
          pendingHomework: 0,
          quizzesToTake: 0,
          outstanding: [],
        },
        nextClass: null,
        announcements: [],
        todos: [],
      };
    }

    const now = new Date();
    const [
      nextClass,
      pendingHomework,
      outstanding,
      enrollments,
      recentClasses,
      announcements,
    ] = await Promise.all([
      this.classSessions
        .find({
          childId: { $in: childIds },
          status: ClassSessionStatus.SCHEDULED,
          scheduledAt: { $gte: now },
        })
        .sort({ scheduledAt: 1 })
        .limit(1)
        .populate({ path: 'courseId', select: 'title' })
        .populate({ path: 'teacherId', select: 'name timeZone' })
        .lean()
        .exec(),
      this.countParentPendingHomework(parentId, childIds),
      // Teachers bill in their own currency, so a parent with two teachers can owe in two.
      this.invoices.aggregate<{ _id: string | null; amountCents: number }>([
        {
          $match: {
            parentId,
            status: InvoiceStatus.PENDING,
          },
        },
        { $group: { _id: '$currency', amountCents: { $sum: '$amountCents' } } },
        { $sort: { _id: 1 } },
      ]),
      this.enrollments
        .find({ childId: { $in: childIds }, isActive: true })
        .select('childId courseId teacherId')
        .lean()
        .exec(),
      this.classSessions
        .find({
          childId: { $in: childIds },
          status: {
            $in: [ClassSessionStatus.COMPLETED, ClassSessionStatus.SCHEDULED],
          },
        })
        .select('childId attendance status')
        .sort({ scheduledAt: -1 })
        .limit(200)
        .lean()
        .exec(),
      this.getParentAnnouncements(childIds),
    ]);
    const courseIds = [
      ...new Set(enrollments.map((entry) => entry.courseId.toString())),
    ].map((id) => id);
    const activeQuizzes = courseIds.length
      ? await this.quizzes
          .find({ courseId: { $in: courseIds }, isActive: true })
          .select('_id courseId')
          .lean()
          .exec()
      : [];
    const quizAttempts = activeQuizzes.length
      ? await this.quizAttempts
          .find({
            childId: { $in: childIds },
            quizId: { $in: activeQuizzes.map((quiz) => quiz._id) },
          })
          .select('quizId childId')
          .lean()
          .exec()
      : [];
    const enrolledCoursesByChild = new Map<string, Set<string>>();
    for (const enrollment of enrollments) {
      const key = enrollment.childId.toString();
      const enrolledCourses =
        enrolledCoursesByChild.get(key) ?? new Set<string>();
      enrolledCourses.add(enrollment.courseId.toString());
      enrolledCoursesByChild.set(key, enrolledCourses);
    }
    const takenQuizKeys = new Set(
      quizAttempts.map(
        (attempt) =>
          `${attempt.childId.toString()}:${attempt.quizId.toString()}`,
      ),
    );
    const quizzesToTake = children.reduce((count, child) => {
      const enrolledCourses = enrolledCoursesByChild.get(child._id.toString());
      if (!enrolledCourses) return count;
      return (
        count +
        activeQuizzes.filter(
          (quiz) =>
            enrolledCourses.has(quiz.courseId.toString()) &&
            !takenQuizKeys.has(
              `${child._id.toString()}:${quiz._id.toString()}`,
            ),
        ).length
      );
    }, 0);
    const recorded = recentClasses.filter(
      (session) =>
        session.status === ClassSessionStatus.COMPLETED &&
        session.attendance !== AttendanceStatus.NOT_RECORDED,
    );
    const attended = recorded.filter(
      (session) =>
        session.attendance === AttendanceStatus.PRESENT ||
        session.attendance === AttendanceStatus.LATE,
    ).length;

    return {
      children,
      stats: {
        attendancePercent: recorded.length
          ? Math.round((attended / recorded.length) * 100)
          : 0,
        pendingHomework,
        quizzesToTake,
        outstanding: outstanding.map((entry) => ({
          currency: entry._id || 'USD',
          amountCents: entry.amountCents,
        })),
      },
      nextClass: nextClass[0] ?? null,
      announcements,
      todos: [],
    };
  }

  private async countParentPendingHomework(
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
            assignment.targetChildIds.some((targetId) =>
              targetId === childId,
            )),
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

  async listTeacherStudents(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    const pageSize = Math.min(Math.max(limit, 1), 200);
    const links = await this.teacherStudents
      .find({ teacherId, isActive: true })
      .select('_id childId createdAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(pageSize)
      .lean()
      .exec();
    const childIds = links.map((link) => link.childId);
    if (childIds.length === 0) return [];

    const children = await this.children
      .find({ _id: { $in: childIds }, isArchived: false })
      .select('parentId firstName lastName dateOfBirth')
      .lean()
      .exec();
    const parentIds = [
      ...new Set(children.map((child) => child.parentId.toString())),
    ].map((id) => id);
    const parents = await this.users
      .find({ _id: { $in: parentIds }, role: UserRole.PARENT, isActive: true })
      .select('name email phone mustChangePassword')
      .lean()
      .exec();
    const childById = new Map(
      children.map((child) => [child._id.toString(), child]),
    );
    const parentById = new Map(
      parents.map((parent) => [parent._id.toString(), parent]),
    );

    return links.flatMap((link) => {
      const child = childById.get(link.childId.toString());
      if (!child) return [];
      const parent = parentById.get(child.parentId.toString());
      return [
        {
          id: link._id,
          linkedAt: link.createdAt,
          child: {
            id: child._id,
            firstName: child.firstName,
            lastName: child.lastName,
            dateOfBirth: child.dateOfBirth,
            parent: parent
              ? {
                  id: parent._id,
                  name: parent.name,
                  email: parent.email,
                  phone: parent.phone,
                  mustChangePassword: parent.mustChangePassword,
                }
              : null,
          },
        },
      ];
    });
  }

  async createTeacherStudent(user: AuthenticatedUser, input: CreateStudentDto) {
    const teacherId = this.objectId(user.id, 'user id');
    const temporaryPassword = randomBytes(8).toString('base64url').slice(0, 10);
    const passwordHash = await hash(temporaryPassword, 12);
    const dateOfBirth = input.dateOfBirth
      ? this.date(input.dateOfBirth, 'dateOfBirth')
      : undefined;
    if (dateOfBirth && dateOfBirth > new Date()) {
      throw new BadRequestException('dateOfBirth cannot be in the future');
    }

    const registration = await this.inTransaction(async (session) => {
      let parent = await this.users
        .findOne({ email: input.parentEmail })
        .session(session)
        .exec();
      const createdParent = !parent;
      if (parent && parent.role !== UserRole.PARENT) {
        throw new ConflictException(
          'That email is already used by a teacher account',
        );
      }
      if (parent && !parent.isActive) {
        throw new ConflictException(
          'That parent account is currently unavailable',
        );
      }
      if (!parent) {
        [parent] = await this.users.create(
          [
            {
              name: input.parentName,
              email: input.parentEmail,
              phone: input.phone,
              passwordHash,
              role: UserRole.PARENT,
              mustChangePassword: true,
              mustChangePasswordUntil: new Date(
                Date.now() + 7 * 24 * 60 * 60 * 1_000,
              ),
            },
          ],
          { session, ordered: true },
        );
      } else if (input.phone && !parent.phone) {
        parent.phone = input.phone;
        await parent.save({ session });
      }

      const [child] = await this.children.create(
        [
          {
            parentId: parent._id,
            firstName: input.childFirstName,
            lastName: input.childLastName,
            dateOfBirth,
          },
        ],
        { session, ordered: true },
      );
      await this.teacherStudents.create(
        [
          {
            teacherId,
            childId: child._id,
            linkedBy: teacherId,
          },
        ],
        { session, ordered: true },
      );

      return {
        child: {
          id: child._id,
          firstName: child.firstName,
          lastName: child.lastName,
          dateOfBirth: child.dateOfBirth,
        },
        parent: {
          id: parent._id,
          name: parent.name,
          email: parent.email,
          phone: parent.phone,
        },
        ...(createdParent
          ? { temporaryPassword, mustChangePassword: true }
          : { parentAlreadyHadAccount: true }),
      };
    });

    const emailTemporaryPassword =
      'temporaryPassword' in registration
        ? registration.temporaryPassword
        : undefined;
    const emailResult = await this.sendStudentRegistrationEmail({
      recipientEmail: registration.parent.email,
      recipientName: registration.parent.name,
      teacherName: user.name,
      learnerName: `${registration.child.firstName} ${registration.child.lastName}`,
      ...(emailTemporaryPassword
        ? { temporaryPassword: emailTemporaryPassword }
        : {}),
    });
    return { ...registration, ...emailResult };
  }

  async resendParentInvitation(user: AuthenticatedUser, childIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const temporaryPassword = randomBytes(8).toString('base64url').slice(0, 10);
    const passwordHash = await hash(temporaryPassword, 12);
    const registration = await this.inTransaction(async (session) => {
      const child = await this.requireTeacherChild(teacherId, childId, {
        session,
      });
      const parent = await this.users
        .findOne({
          _id: child.parentId,
          role: UserRole.PARENT,
          isActive: true,
        })
        .session(session)
        .exec();
      if (!parent) throw new NotFoundException('Parent account not found');
      if (!parent.mustChangePassword) {
        throw new ConflictException(
          'The parent has already set a password; there is no one-time password to resend',
        );
      }

      parent.passwordHash = passwordHash;
      parent.mustChangePasswordUntil = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1_000,
      );
      await parent.save({ session });

      return {
        child: {
          firstName: child.firstName,
          lastName: child.lastName,
        },
        parent: {
          name: parent.name,
          email: parent.email,
        },
        temporaryPassword,
        mustChangePassword: true,
      };
    });
    const emailResult = await this.sendStudentRegistrationEmail({
      recipientEmail: registration.parent.email,
      recipientName: registration.parent.name,
      teacherName: user.name,
      learnerName: `${registration.child.firstName} ${registration.child.lastName}`,
      temporaryPassword,
    });
    return { ...registration, ...emailResult };
  }

  private async sendStudentRegistrationEmail(
    details: StudentRegistrationEmail,
  ) {
    try {
      await this.email.sendStudentRegistrationEmail(details);
      return { emailSent: true as const };
    } catch (error) {
      if (!(error instanceof EmailDeliveryError)) throw error;
      console.error('Student registration email failed', { code: error.code });
      return {
        emailSent: false as const,
        emailMessage: details.temporaryPassword
          ? 'The learner was added, but the sign-in email could not be sent. Share the one-time password securely with the parent.'
          : 'The learner was added, but the parent notification email could not be sent. The parent can still use their existing sign-in details.',
      };
    }
  }

  async unlinkTeacherStudent(user: AuthenticatedUser, childIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireTeacherChild(teacherId, childId);
    await this.teacherStudents.updateOne(
      { teacherId, childId, isActive: true },
      { $set: { isActive: false } },
    );
    return { success: true };
  }

  async listParentChildren(user: AuthenticatedUser) {
    const parentId = this.objectId(user.id, 'user id');
    return this.children
      .find({ parentId, isArchived: false })
      .select('_id firstName lastName dateOfBirth createdAt')
      .sort({ createdAt: 1 })
      .lean()
      .exec();
  }

  async createParentChild(user: AuthenticatedUser, input: CreateChildDto) {
    const parentId = this.objectId(user.id, 'user id');
    const dateOfBirth = input.dateOfBirth
      ? this.date(input.dateOfBirth, 'dateOfBirth')
      : undefined;
    if (dateOfBirth && dateOfBirth > new Date()) {
      throw new BadRequestException('dateOfBirth cannot be in the future');
    }
    const child = await this.children.create({
      parentId,
      firstName: input.firstName,
      lastName: input.lastName,
      dateOfBirth,
    });
    return {
      id: child._id,
      firstName: child.firstName,
      lastName: child.lastName,
      dateOfBirth: child.dateOfBirth,
    };
  }

  async updateParentChild(
    user: AuthenticatedUser,
    childIdValue: string,
    input: UpdateChildDto,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    if (input.dateOfBirth) {
      const dateOfBirth = this.date(input.dateOfBirth, 'dateOfBirth');
      if (dateOfBirth > new Date()) {
        throw new BadRequestException('dateOfBirth cannot be in the future');
      }
      input.dateOfBirth = dateOfBirth.toISOString();
    }
    const updated = await this.children
      .findOneAndUpdate(
        { _id: childId, parentId, isArchived: false },
        { $set: input },
        { new: true, runValidators: true },
      )
      .select('_id firstName lastName dateOfBirth')
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Student not found');
    return updated;
  }

  async archiveParentChild(user: AuthenticatedUser, childIdValue: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    await this.children.updateOne(
      { _id: childId, parentId, isArchived: false },
      { $set: { isArchived: true } },
    );
    await this.teacherStudents.updateMany(
      { childId, isActive: true },
      { $set: { isActive: false } },
    );
    return { success: true };
  }

  async linkParentChildTeacher(
    user: AuthenticatedUser,
    childIdValue: string,
    teacherEmail: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const teacher = await this.teachers
      .findOne({
        email: teacherEmail.trim().toLowerCase(),
        isActive: true,
      })
      .select('_id name email')
      .lean()
      .exec();
    if (!teacher) throw new NotFoundException('Teacher not found');
    const teacherId = teacher._id;
    const existing = await this.teacherStudents.findOne({
      teacherId,
      childId,
    });
    if (existing?.isActive) {
      throw new ConflictException(
        'This student is already linked to that teacher',
      );
    }
    if (existing) {
      await this.teacherStudents.updateOne(
        { _id: existing._id, isActive: false },
        { $set: { isActive: true, linkedBy: parentId } },
      );
    } else {
      await this.teacherStudents.create({
        teacherId,
        childId,
        linkedBy: parentId,
      });
    }
    return {
      teacher: { id: teacher._id, name: teacher.name, email: teacher.email },
    };
  }

  async unlinkParentChildTeacher(
    user: AuthenticatedUser,
    childIdValue: string,
    teacherIdValue: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const teacherId = this.objectId(teacherIdValue, 'teacherId');
    await this.requireParentChild(parentId, childId);
    const result = await this.teacherStudents.updateOne(
      { teacherId, childId, isActive: true },
      { $set: { isActive: false } },
    );
    if (result.modifiedCount !== 1) {
      throw new NotFoundException('Teacher link not found');
    }
    return { success: true };
  }

  async listParentChildTeachers(user: AuthenticatedUser, childIdValue: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const links = await this.teacherStudents
      .find({ childId, isActive: true })
      .select('teacherId createdAt')
      .lean()
      .exec();
    const teachers = await this.teachers
      .find({
        _id: { $in: links.map((link) => link.teacherId) },
        isActive: true,
      })
      .select('name email')
      .lean()
      .exec();
    const byId = new Map(
      teachers.map((teacher) => [teacher._id.toString(), teacher]),
    );
    return links.flatMap((link) => {
      const teacher = byId.get(link.teacherId.toString());
      return teacher
        ? [
            {
              id: teacher._id,
              name: teacher.name,
              email: teacher.email,
              linkedAt: link.createdAt,
            },
          ]
        : [];
    });
  }

  async listTeacherCourses(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.courses
      .find({ teacherId })
      .select('_id title description classCount isActive createdAt')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean()
      .exec();
  }

  async createCourse(user: AuthenticatedUser, input: CreateCourseDto) {
    const teacherId = this.objectId(user.id, 'user id');
    const course = await this.courses.create({
      ...input,
      teacherId,
    });
    return course;
  }

  async updateCourse(
    user: AuthenticatedUser,
    courseIdValue: string,
    input: UpdateCourseDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    await this.requireTeacherCourse(teacherId, courseId);
    const course = await this.courses
      .findOneAndUpdate(
        { _id: courseId, teacherId },
        { $set: input },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  async archiveCourse(user: AuthenticatedUser, courseIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    await this.requireTeacherCourse(teacherId, courseId);
    await this.courses.updateOne(
      { _id: courseId, teacherId },
      { $set: { isActive: false } },
    );
    return { success: true };
  }

  async listParentCourses(user: AuthenticatedUser, childIdValue: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    await this.requireParentChild(parentId, childId);
    const enrollments = await this.enrollments
      .find({ childId, isActive: true })
      .select('courseId teacherId enrolledAt feePerClassCents')
      .sort({ enrolledAt: -1 })
      .lean()
      .exec();
    const courseIds = enrollments.map((entry) => entry.courseId);
    const courses = await this.courses
      .find({ _id: { $in: courseIds }, isActive: true })
      .select('_id title description classCount teacherId')
      .lean()
      .exec();
    const teacherIds = [
      ...new Set(courses.map((course) => course.teacherId.toString())),
    ].map((id) => id);
    const teachers = await this.teachers
      .find({
        _id: { $in: teacherIds },
        isActive: true,
      })
      .select('name currency')
      .lean()
      .exec();
    const courseById = new Map(
      courses.map((course) => [course._id.toString(), course]),
    );
    const teacherById = new Map(
      teachers.map((teacher) => [teacher._id.toString(), teacher]),
    );
    return enrollments.flatMap((enrollment) => {
      const course = courseById.get(enrollment.courseId.toString());
      if (!course) return [];
      return [
        {
          enrollmentId: enrollment._id,
          enrolledAt: enrollment.enrolledAt,
          feePerClassCents: enrollment.feePerClassCents,
          course: {
            id: course._id,
            title: course.title,
            description: course.description,
            classCount: course.classCount,
            teacher: teacherById.get(course.teacherId.toString()) ?? null,
          },
        },
      ];
    });
  }

  async getTeacherCourseCurriculum(
    user: AuthenticatedUser,
    courseIdValue: string,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    const course = await this.requireTeacherCourse(teacherId, courseId);
    return this.buildCourseCurriculum(course);
  }

  async getParentCourseCurriculum(
    user: AuthenticatedUser,
    childIdValue: string,
    courseIdValue: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const courseId = this.objectId(courseIdValue, 'courseId');
    const { course } = await this.requireParentEnrollment(
      parentId,
      childId,
      courseId,
    );
    return this.buildCourseCurriculum(course);
  }

  private async buildCourseCurriculum(course: {
    _id: Id;
    title: string;
    description: string;
    classCount?: number;
  }) {
    const modules = await this.modules
      .find({ courseId: course._id })
      .select('_id title position')
      .sort({ position: 1 })
      .lean()
      .exec();
    const lessons = modules.length
      ? await this.lessons
          .find({ moduleId: { $in: modules.map((module) => module._id) } })
          .select(
            '_id moduleId title objectives homeworkInstruction expectedResult expectedImageKey expectedImageContentType expectedImageName starterCode codingLanguage position',
          )
          .sort({ position: 1 })
          .lean()
          .exec()
      : [];
    const resources = lessons.length
      ? await this.resources
          .find({ lessonId: { $in: lessons.map((lesson) => lesson._id) } })
          .select(
            '_id lessonId title type url storageKey contentType originalName createdAt',
          )
          .sort({ createdAt: -1 })
          .lean()
          .exec()
      : [];
    const displayResources = await Promise.all(
      resources.map(async (resource) => {
        const { storageKey, contentType, originalName, ...displayResource } =
          resource;
        return {
          ...displayResource,
          url:
            storageKey && contentType
              ? await this.storage.createDownloadUrl(
                  storageKey,
                  contentType,
                  originalName,
                )
              : resource.url,
        };
      }),
    );
    const resourcesByLesson = new Map<string, typeof displayResources>();
    for (const resource of displayResources) {
      const key = resource.lessonId.toString();
      const items = resourcesByLesson.get(key) ?? [];
      items.push(resource);
      resourcesByLesson.set(key, items);
    }
    const displayLessons = await Promise.all(
      lessons.map(async (lesson) => ({
        ...lesson,
        expectedImageUrl:
          lesson.expectedImageKey && lesson.expectedImageContentType
            ? await this.storage.createDownloadUrl(
                lesson.expectedImageKey,
                lesson.expectedImageContentType,
                lesson.expectedImageName,
              )
            : undefined,
      })),
    );
    const lessonsByModule = new Map<string, typeof displayLessons>();
    for (const lesson of displayLessons) {
      const key = lesson.moduleId.toString();
      const items = lessonsByModule.get(key) ?? [];
      items.push(lesson);
      lessonsByModule.set(key, items);
    }
    return {
      course: {
        id: course._id,
        title: course.title,
        description: course.description,
        classCount: course.classCount,
      },
      modules: modules.map((module) => ({
        ...module,
        lessons: (lessonsByModule.get(module._id.toString()) ?? []).map(
          (lesson) => ({
            ...lesson,
            resources: resourcesByLesson.get(lesson._id.toString()) ?? [],
          }),
        ),
      })),
    };
  }

  async createModule(
    user: AuthenticatedUser,
    courseIdValue: string,
    input: CreateModuleDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = this.objectId(courseIdValue, 'courseId');
    await this.requireTeacherCourse(teacherId, courseId);
    try {
      return await this.modules.create({ ...input, courseId });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('A module already uses that position');
      }
      throw error;
    }
  }

  async createLesson(
    user: AuthenticatedUser,
    moduleIdValue: string,
    input: CreateLessonDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const moduleId = this.objectId(moduleIdValue, 'moduleId');
    const module = await this.modules.findById(moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    try {
      return await this.lessons.create({ ...input, moduleId });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('A lesson already uses that position');
      }
      throw error;
    }
  }

  async updateLesson(
    user: AuthenticatedUser,
    lessonIdValue: string,
    input: UpdateLessonDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const lessonId = this.objectId(lessonIdValue, 'lessonId');
    const lesson = await this.lessons.findById(lessonId).lean().exec();
    if (!lesson) throw new NotFoundException('Lesson not found');
    const module = await this.modules.findById(lesson.moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    const updated = await this.lessons
      .findOneAndUpdate(
        { _id: lessonId, moduleId: lesson.moduleId },
        { $set: input },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Lesson not found');
    return updated;
  }

  async createResource(
    user: AuthenticatedUser,
    lessonIdValue: string,
    input: CreateResourceDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const lessonId = this.objectId(lessonIdValue, 'lessonId');
    const lesson = await this.lessons.findById(lessonId).lean().exec();
    if (!lesson) throw new NotFoundException('Lesson not found');
    const module = await this.modules.findById(lesson.moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    return this.resources.create({ ...input, lessonId });
  }

  async uploadLessonAsset(
    user: AuthenticatedUser,
    lessonIdValue: string,
    input: UploadLessonAssetDto,
    file: LessonAssetFile,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const lessonId = this.objectId(lessonIdValue, 'lessonId');
    const lesson = await this.lessons.findById(lessonId).lean().exec();
    if (!lesson) throw new NotFoundException('Lesson not found');
    const module = await this.modules.findById(lesson.moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);

    const details = validateLessonAsset(file, input.kind);
    const key = createLessonAssetKey(
      teacherId.toString(),
      lessonId.toString(),
      input.kind,
      details.originalName,
    );
    await this.storage.putObject(key, file, details.contentType);
    try {
      if (input.kind === 'slides') {
        if (!details.resourceType) {
          throw new BadRequestException('Could not determine slide file type');
        }
        const url = await this.storage.createDownloadUrl(
          key,
          details.contentType,
          details.originalName,
        );
        const objectUrl = this.storage.createObjectUrl(key);
        const resource = await this.resources.create({
          lessonId,
          title: input.title || details.originalName,
          type: details.resourceType,
          url: objectUrl,
          storageKey: key,
          contentType: details.contentType,
          originalName: details.originalName,
        });
        return {
          id: resource._id,
          lessonId: resource.lessonId,
          title: resource.title,
          type: resource.type,
          url,
          createdAt: resource.createdAt,
          updatedAt: resource.updatedAt,
        };
      }

      const url = await this.storage.createDownloadUrl(
        key,
        details.contentType,
        details.originalName,
      );
      const objectUrl = this.storage.createObjectUrl(key);
      const updatedLesson = await this.lessons
        .findOneAndUpdate(
          { _id: lessonId, moduleId: lesson.moduleId },
          {
            $set: {
              expectedImageKey: key,
              expectedImageUrl: objectUrl,
              expectedImageContentType: details.contentType,
              expectedImageName: details.originalName,
            },
          },
          { new: true, runValidators: true },
        )
        .lean()
        .exec();
      if (!updatedLesson) throw new NotFoundException('Lesson not found');
      if (lesson.expectedImageKey) {
        try {
          await this.storage.deleteObject(lesson.expectedImageKey);
        } catch (cleanupError) {
          console.error(
            'Unable to remove the replaced lesson image from object storage',
            cleanupError,
          );
        }
      }
      return { ...updatedLesson, expectedImageUrl: url };
    } catch (error) {
      try {
        await this.storage.deleteObject(key);
      } catch (cleanupError) {
        console.error(
          'Unable to remove an unlinked lesson asset',
          cleanupError,
        );
      }
      throw error;
    }
  }

  async enrollChild(
    user: AuthenticatedUser,
    childIdValue: string,
    input: EnrollChildDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const courseId = this.objectId(input.courseId, 'courseId');
    await this.requireTeacherChild(teacherId, childId);
    const course = await this.requireTeacherCourse(teacherId, courseId);
    if (!course.isActive) throw new ConflictException('Course is archived');

    const existing = await this.enrollments.exists({
      childId,
      courseId,
      isActive: true,
    });
    if (existing) throw new ConflictException('Student is already enrolled');

    const classCount =
      course.classCount ?? (await this.courseLessonCount(courseId));
    if (classCount < 1) {
      throw new BadRequestException(
        'Add at least one lesson or set the course class count before enrolling students',
      );
    }

    const teacher = await this.teachers
      .findOne({ _id: teacherId, isActive: true })
      .select('meetingUrl timeZone currency')
      .lean()
      .exec();
    if (!teacher) throw new NotFoundException('Teacher profile not found');
    const meetingUrl = input.meetingUrl ?? teacher.meetingUrl;
    if (!meetingUrl) {
      throw new BadRequestException(
        'Set a Google Meet or Zoom link in your teacher profile before enrolling a student',
      );
    }
    this.assertMeetingUrl(meetingUrl);
    const timeZone = teacher.timeZone || 'UTC';
    const scheduledAt = this.generateWeeklySchedule(
      input.firstClassDate,
      input.weekdays,
      input.startMinute,
      timeZone,
      classCount,
    );
    await this.assertScheduleHasNoClashes(teacherId, childId, scheduledAt);

    const modules = await this.modules
      .find({ courseId })
      .select('_id position')
      .sort({ position: 1, _id: 1 })
      .lean()
      .exec();
    const lessons = modules.length
      ? await this.lessons
          .find({ moduleId: { $in: modules.map((module) => module._id) } })
          .select('_id title position')
          .sort({ position: 1, _id: 1 })
          .lean()
          .exec()
      : [];

    return this.inTransaction(async (session) => {
      const [enrollment] = await this.enrollments.create(
        [
          {
            teacherId,
            childId,
            courseId,
            feePerClassCents: input.feePerClassCents,
            meetingUrl,
            weekdays: input.weekdays,
            startMinute: input.startMinute,
            timeZone,
          },
        ],
        { session, ordered: true },
      );
      const child = await this.children
        .findById(childId)
        .select('parentId firstName lastName')
        .session(session)
        .lean()
        .exec();
      if (!child) throw new NotFoundException('Student not found');
      const amountCents = classCount * input.feePerClassCents;
      const [invoice] = await this.invoices.create(
        [
          {
            teacherId,
            parentId: child.parentId,
            childId,
            courseId,
            enrollmentId: enrollment._id,
            number: `INV-${Date.now()}-${randomUUID().slice(0, 8)}`,
            description: `${course.title} · ${classCount} classes`,
            amountCents,
            currency: teacher.currency || 'USD',
            dueAt: input.dueAt ? this.date(input.dueAt, 'dueAt') : undefined,
          },
        ],
        { session, ordered: true },
      );
      const classes = await this.classSessions.create(
        scheduledAt.map((start, index) => ({
          teacherId,
          childId,
          courseId,
          enrollmentId: enrollment._id,
          ...(lessons[index] ? { lessonId: lessons[index]._id } : {}),
          number: index + 1,
          title:
            lessons[index]?.title ?? `${course.title} - Class ${index + 1}`,
          scheduledAt: start,
          durationMinutes: 60,
          meetingUrl,
          feeCents: input.feePerClassCents,
          createdBy: teacherId,
        })),
        { session, ordered: true },
      );
      return { enrollment, invoice, classes };
    });
  }

  private generateWeeklySchedule(
    firstClassDate: string,
    weekdays: number[],
    startMinute: number,
    timeZone: string,
    classCount: number,
  ): Date[] {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(firstClassDate);
    if (!match) {
      throw new BadRequestException('firstClassDate must use YYYY-MM-DD');
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const firstDay = new Date(Date.UTC(year, month - 1, day));
    if (
      firstDay.getUTCFullYear() !== year ||
      firstDay.getUTCMonth() !== month - 1 ||
      firstDay.getUTCDate() !== day
    ) {
      throw new BadRequestException(
        'firstClassDate must be a valid calendar date',
      );
    }
    const selectedWeekdays = new Set(weekdays);
    if (selectedWeekdays.size === 0) {
      throw new BadRequestException('Select at least one weekday');
    }

    const starts: Date[] = [];
    const maxDays = classCount * 7 + 7;
    for (
      let offset = 0;
      offset < maxDays && starts.length < classCount;
      offset++
    ) {
      const localDate = new Date(
        firstDay.getTime() + offset * 24 * 60 * 60_000,
      );
      if (!selectedWeekdays.has(localDate.getUTCDay())) continue;
      const start = zonedDateTimeToUtc(
        localDate.getUTCFullYear(),
        localDate.getUTCMonth() + 1,
        localDate.getUTCDate(),
        Math.floor(startMinute / 60),
        startMinute % 60,
        timeZone,
      );
      if (start) starts.push(start);
    }
    if (starts.length !== classCount) {
      throw new BadRequestException(
        'Could not generate the requested schedule',
      );
    }
    this.assertFutureTime(starts[0]);
    return starts;
  }

  private async assertScheduleHasNoClashes(
    teacherId: Id,
    childId: Id,
    starts: Date[],
  ): Promise<void> {
    if (starts.length === 0) return;
    const startsAt = starts.map((date) => date.getTime());
    const existing = await this.classSessions
      .find({
        status: ClassSessionStatus.SCHEDULED,
        scheduledAt: {
          $gte: new Date(Math.min(...startsAt) - 240 * 60_000),
          $lt: new Date(Math.max(...startsAt) + 240 * 60_000),
        },
        $or: [{ teacherId }, { childId }],
      })
      .select('scheduledAt durationMinutes')
      .lean()
      .exec();
    const existingTimes = existing.map((session) => ({
      start: new Date(session.scheduledAt).getTime(),
      end:
        new Date(session.scheduledAt).getTime() +
        session.durationMinutes * 60_000,
    }));
    for (let index = 0; index < starts.length; index += 1) {
      const start = starts[index].getTime();
      const clash = existingTimes.find(
        (session) =>
          Math.abs(session.start - start) < 60 * 60_000 ||
          (session.start < start + 60 * 60_000 && session.end > start),
      );
      if (clash) {
        throw new ConflictException(
          `Schedule conflicts with an existing class at ${new Date(clash.start).toISOString()}`,
        );
      }
      const priorStarts = starts.slice(0, index);
      if (priorStarts.some((prior) => start - prior.getTime() < 60 * 60_000)) {
        throw new ConflictException(
          `Generated classes are less than one hour apart at ${starts[index].toISOString()}`,
        );
      }
    }
  }

  async listTeacherAvailability(user: AuthenticatedUser) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.availability
      .find({ teacherId, isActive: true })
      .select('_id dayOfWeek startMinute endMinute timeZone startDate endDate createdAt')
      .sort({ dayOfWeek: 1, startMinute: 1 })
      .lean()
      .exec();
  }

  async addAvailability(
    user: AuthenticatedUser,
    input: {
      dayOfWeek?: number;
      dayOfWeeks?: number[];
      startMinute: number;
      endMinute: number;
      timeZone: string;
      startDate?: string;
      endDate?: string;
    },
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    if (
      input.endMinute - input.startMinute < 60 ||
      input.startMinute % 60 !== 0 ||
      input.endMinute % 60 !== 0
    ) {
      throw new BadRequestException(
        'Availability must contain full 60-minute slots aligned to the hour',
      );
    }
    zonedParts(new Date(), input.timeZone);
    const parseDate = (value: string, field: 'startDate' | 'endDate') => {
      const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || !/^\d{4}-\d{2}-\d{2}/.test(value)) {
        throw new BadRequestException(`${field} must be a valid date`);
      }
      return date;
    };
    const startDate = input.startDate ? parseDate(input.startDate, 'startDate') : undefined;
    const endDate = input.endDate ? parseDate(input.endDate, 'endDate') : startDate;
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException('endDate must be on or after startDate');
    }
    if (startDate && startDate < new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`)) {
      throw new BadRequestException('Availability dates cannot be in the past');
    }

    let dayOfWeeks = [
      ...new Set(input.dayOfWeeks?.length
        ? input.dayOfWeeks
        : input.dayOfWeek !== undefined
          ? [input.dayOfWeek]
          : []),
    ].sort((left, right) => left - right);
    if (startDate) {
      const rangeEnd = endDate ?? startDate;
      const weekdaysInRange = new Set<number>();
      for (
        let cursor = new Date(startDate);
        cursor <= rangeEnd;
        cursor = new Date(cursor.getTime() + 24 * 60 * 60_000)
      ) {
        weekdaysInRange.add(cursor.getUTCDay());
      }
      dayOfWeeks = dayOfWeeks.length
        ? dayOfWeeks.filter((day) => weekdaysInRange.has(day))
        : [...weekdaysInRange];
    }
    if (dayOfWeeks.length === 0) {
      throw new BadRequestException('Pick at least one day for availability');
    }

    const existing = await this.availability
      .find({ teacherId, isActive: true })
      .select('dayOfWeek startMinute endMinute startDate endDate')
      .lean()
      .exec();
    const datesOverlap = (
      leftStart: Date | undefined,
      leftEnd: Date | undefined,
      rightStart: Date | undefined,
      rightEnd: Date | undefined,
    ) => {
      if (!leftStart && !rightStart) return true;
      if (!leftStart || !rightStart) return true;
      return leftStart <= (rightEnd ?? rightStart) && rightStart <= (leftEnd ?? leftStart);
    };
    const overlap = existing.find((slot) =>
      dayOfWeeks.includes(slot.dayOfWeek)
      && input.startMinute < slot.endMinute
      && input.endMinute > slot.startMinute
      && datesOverlap(
        startDate,
        endDate,
        slot.startDate,
        slot.endDate,
      ),
    );
    if (overlap) {
      throw new ConflictException('Availability overlaps an existing slot');
    }
    try {
      const records = dayOfWeeks.map((dayOfWeek) => ({
        teacherId,
        dayOfWeek,
        startMinute: input.startMinute,
        endMinute: input.endMinute,
        timeZone: input.timeZone,
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
      }));
      return await this.availability.create(records);
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('Availability slot already exists');
      }
      throw error;
    }
  }

  async removeAvailability(user: AuthenticatedUser, slotIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const slotId = this.objectId(slotIdValue, 'slotId');
    const result = await this.availability.updateOne(
      { _id: slotId, teacherId, isActive: true },
      { $set: { isActive: false } },
    );
    if (result.modifiedCount !== 1) {
      throw new NotFoundException('Availability slot not found');
    }
    return { success: true };
  }

  async listTeacherClasses(
    user: AuthenticatedUser,
    range: DateRange,
    limit = 100,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    this.assertRange(range);
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) return [];
    return this.classSessions
      .find({
        teacherId,
        childId: { $in: childIds },
        ...this.rangeFilter(range),
      })
      .select(
        '_id childId courseId lessonId number title scheduledAt durationMinutes meetingUrl status attendance feeCents completedAt',
      )
      .sort({ scheduledAt: 1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'childId', select: 'firstName lastName' })
      .populate({ path: 'courseId', select: 'title' })
      .populate({ path: 'lessonId', select: 'title' })
      .lean()
      .exec();
  }

  async createTeacherClass(
    user: AuthenticatedUser,
    input: {
      childId: string;
      courseId: string;
      lessonId?: string;
      scheduledAt: string;
      durationMinutes?: number;
      meetingUrl?: string;
    },
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const childId = this.objectId(input.childId, 'childId');
    const courseId = this.objectId(input.courseId, 'courseId');
    await this.requireTeacherChild(teacherId, childId);
    await this.requireTeacherCourse(teacherId, courseId);
    const enrollment = await this.enrollments
      .findOne({ teacherId, childId, courseId, isActive: true })
      .lean()
      .exec();
    if (!enrollment) throw new NotFoundException('Course enrollment not found');
    const profile = await this.teachers
      .findById(teacherId)
      .select('meetingUrl')
      .lean()
      .exec();
    const meetingUrl =
      input.meetingUrl ?? enrollment.meetingUrl ?? profile?.meetingUrl;
    if (!meetingUrl) {
      throw new BadRequestException(
        'Set a Google Meet or Zoom link in your teacher profile before scheduling a class',
      );
    }
    this.assertMeetingUrl(meetingUrl);
    const lessonId = input.lessonId
      ? this.objectId(input.lessonId, 'lessonId')
      : undefined;
    if (lessonId)
      await this.requireLessonInCourse(teacherId, courseId, lessonId);
    const scheduledAt = this.date(input.scheduledAt, 'scheduledAt');
    const durationMinutes = input.durationMinutes ?? 60;
    this.assertFutureTime(scheduledAt);
    await this.assertNoClassOverlap(
      teacherId,
      childId,
      scheduledAt,
      durationMinutes,
      undefined,
    );
    try {
      return await this.classSessions.create({
        teacherId,
        childId,
        courseId,
        enrollmentId: enrollment._id,
        lessonId,
        scheduledAt,
        durationMinutes,
        meetingUrl,
        feeCents: enrollment.feePerClassCents,
        createdBy: teacherId,
      });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException(
          'The student or teacher is already booked at that time',
        );
      }
      throw error;
    }
  }

  async listParentClasses(
    user: AuthenticatedUser,
    childIdValue: string | undefined,
    range: DateRange,
    limit = 100,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    this.assertRange(range);
    const childIds = childIdValue
      ? [
          (
            await this.requireParentChild(
              parentId,
              this.objectId(childIdValue, 'childId'),
            )
          )._id,
        ]
      : (
          await this.children
            .find({ parentId, isArchived: false })
            .select('_id')
            .lean()
            .exec()
        ).map((child) => child._id);
    if (childIds.length === 0) return [];
    return this.classSessions
      .find({ childId: { $in: childIds }, ...this.rangeFilter(range) })
      .select(
        '_id childId teacherId courseId lessonId number title scheduledAt durationMinutes meetingUrl status attendance',
      )
      .sort({ scheduledAt: 1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'teacherId', select: 'name timeZone' })
      .populate({ path: 'courseId', select: 'title' })
      .populate({ path: 'lessonId', select: 'title' })
      .lean()
      .exec();
  }

  async getBookingSlots(
    user: AuthenticatedUser,
    childIdValue: string,
    courseIdValue: string,
    fromValue?: string,
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const courseId = this.objectId(courseIdValue, 'courseId');
    const { enrollment, course } = await this.requireParentEnrollment(
      parentId,
      childId,
      courseId,
    );
    const teacherId = enrollment.teacherId;
    const teacherLink = await this.teacherStudents.exists({
      teacherId,
      childId,
      isActive: true,
    });
    if (!teacherLink)
      throw new NotFoundException('Teacher relationship not found');

    const now = new Date();
    const requestedFrom = fromValue ? this.date(fromValue, 'from') : now;
    const start = requestedFrom > now ? requestedFrom : now;
    const end = new Date(start.getTime() + 31 * 24 * 60 * 60 * 1_000);
    const [slots, teacher] = await Promise.all([
      this.availability
        .find({ teacherId, isActive: true })
        .select('dayOfWeek startMinute endMinute timeZone startDate endDate')
        .lean()
        .exec(),
      this.teachers.findById(teacherId).select('name currency').lean().exec(),
    ]);
    if (slots.length === 0) return { course: course.title, slots: [] };
    const sessions = await this.classSessions
      .find({
        $or: [{ teacherId }, { childId }],
        status: ClassSessionStatus.SCHEDULED,
        scheduledAt: {
          $gte: new Date(start.getTime() - 240 * 60_000),
          $lt: end,
        },
      })
      .select('scheduledAt durationMinutes')
      .lean()
      .exec();
    const available: Array<{
      startAt: string;
      teacherName: string | undefined;
      timeZone: string;
      durationMinutes: number;
    }> = [];
    for (const slot of slots) {
      const localStart = zonedParts(start, slot.timeZone);
      const localStartUtc = Date.UTC(
        localStart.year,
        localStart.month - 1,
        localStart.day,
      );
      for (let offset = 0; offset < 32; offset += 1) {
        const localDate = new Date(localStartUtc + offset * 24 * 60 * 60_000);
        const year = localDate.getUTCFullYear();
        const month = localDate.getUTCMonth() + 1;
        const day = localDate.getUTCDate();
        if (localDate.getUTCDay() !== slot.dayOfWeek) continue;
        if (
          slot.startDate
          && localDate < new Date(slot.startDate.toISOString().slice(0, 10) + 'T00:00:00.000Z')
        ) continue;
        if (
          slot.endDate
          && localDate > new Date(slot.endDate.toISOString().slice(0, 10) + 'T23:59:59.999Z')
        ) continue;
        for (
          let minute = slot.startMinute;
          minute + 60 <= slot.endMinute;
          minute += 60
        ) {
          const startAt = zonedDateTimeToUtc(
            year,
            month,
            day,
            Math.floor(minute / 60),
            minute % 60,
            slot.timeZone,
          );
          if (
            !startAt ||
            startAt < start ||
            startAt >= end ||
            sessions.some((session) => {
              const existingStart = new Date(session.scheduledAt).getTime();
              const existingEnd =
                existingStart + session.durationMinutes * 60_000;
              return (
                existingStart < startAt.getTime() + 60 * 60_000 &&
                existingEnd > startAt.getTime()
              );
            })
          ) {
            continue;
          }
          available.push({
            startAt: startAt.toISOString(),
            teacherName: teacher?.name,
            timeZone: slot.timeZone,
            durationMinutes: 60,
          });
        }
      }
    }
    available.sort((left, right) => left.startAt.localeCompare(right.startAt));
    return {
      course: course.title,
      feePerClassCents: enrollment.feePerClassCents,
      currency: teacher?.currency ?? 'USD',
      slots: available,
    };
  }

  async bookParentClass(
    user: AuthenticatedUser,
    input: { childId: string; courseId: string; scheduledAt: string },
  ) {
    const parentId = this.objectId(user.id, 'user id');
    const childId = this.objectId(input.childId, 'childId');
    const courseId = this.objectId(input.courseId, 'courseId');
    const { enrollment } = await this.requireParentEnrollment(
      parentId,
      childId,
      courseId,
    );
    const teacherId = enrollment.teacherId;
    const profile = await this.teachers
      .findById(teacherId)
      .select('meetingUrl')
      .lean()
      .exec();
    const meetingUrl = enrollment.meetingUrl ?? profile?.meetingUrl;
    if (!meetingUrl) {
      throw new ConflictException(
        'The teacher has not configured a Google Meet or Zoom link',
      );
    }
    this.assertMeetingUrl(meetingUrl);
    await this.teacherStudents
      .exists({ teacherId, childId, isActive: true })
      .then((exists) => {
        if (!exists)
          throw new NotFoundException('Teacher relationship not found');
      });
    const scheduledAt = this.date(input.scheduledAt, 'scheduledAt');
    this.assertFutureTime(scheduledAt);
    const slots = await this.availability
      .find({ teacherId, isActive: true })
      .select('dayOfWeek startMinute endMinute timeZone startDate endDate')
      .lean()
      .exec();
    const validSlot = slots.some((slot) => {
      const local = zonedParts(scheduledAt, slot.timeZone);
      const minute = local.hour * 60 + local.minute;
      const localDate = new Date(Date.UTC(local.year, local.month - 1, local.day));
      if (
        slot.startDate
        && localDate < new Date(slot.startDate.toISOString().slice(0, 10) + 'T00:00:00.000Z')
      ) return false;
      if (
        slot.endDate
        && localDate > new Date(slot.endDate.toISOString().slice(0, 10) + 'T23:59:59.999Z')
      ) return false;
      return (
        local.weekday === slot.dayOfWeek &&
        minute % 60 === 0 &&
        minute >= slot.startMinute &&
        minute + 60 <= slot.endMinute
      );
    });
    if (!validSlot) {
      throw new BadRequestException(
        'That time is outside the teacher’s availability',
      );
    }
    await this.assertNoClassOverlap(teacherId, childId, scheduledAt, 60);
    try {
      return await this.classSessions.create({
        teacherId,
        childId,
        courseId,
        enrollmentId: enrollment._id,
        scheduledAt,
        durationMinutes: 60,
        meetingUrl,
        feeCents: enrollment.feePerClassCents,
        createdBy: parentId,
      });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('That class time was just booked');
      }
      throw error;
    }
  }

  async updateTeacherClass(
    user: AuthenticatedUser,
    classIdValue: string,
    input: {
      status?: ClassSessionStatus;
      attendance?: AttendanceStatus;
      scheduledAt?: string;
      meetingUrl?: string;
    },
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const classId = this.objectId(classIdValue, 'classId');
    const current = await this.classSessions
      .findOne({ _id: classId, teacherId })
      .lean()
      .exec();
    if (!current) throw new NotFoundException('Class not found');
    await this.requireTeacherChild(teacherId, current.childId);
    if (input.scheduledAt && current.status !== ClassSessionStatus.SCHEDULED) {
      throw new ConflictException(
        'A completed or cancelled class cannot be rescheduled',
      );
    }
    if (input.scheduledAt && input.status === ClassSessionStatus.COMPLETED) {
      throw new BadRequestException(
        'Complete a class separately from rescheduling it',
      );
    }
    const scheduledAt = input.scheduledAt
      ? this.date(input.scheduledAt, 'scheduledAt')
      : undefined;
    if (scheduledAt) {
      this.assertFutureTime(scheduledAt);
      await this.assertNoClassOverlap(
        teacherId,
        current.childId,
        scheduledAt,
        current.durationMinutes,
        classId,
      );
    }
    if (input.meetingUrl) this.assertMeetingUrl(input.meetingUrl);
    if (
      input.status &&
      current.status !== ClassSessionStatus.SCHEDULED &&
      input.status !== current.status
    ) {
      throw new ConflictException(
        'A completed or cancelled class cannot be changed',
      );
    }
    if (
      input.status === ClassSessionStatus.SCHEDULED &&
      current.status !== ClassSessionStatus.SCHEDULED
    ) {
      throw new BadRequestException(
        'A class cannot be rescheduled through this endpoint',
      );
    }

    if (input.status === ClassSessionStatus.COMPLETED) {
      return this.inTransaction(async (session) => {
        const completedAt = new Date();
        const updated = await this.classSessions
          .findOneAndUpdate(
            { _id: classId, teacherId, status: ClassSessionStatus.SCHEDULED },
            {
              $set: {
                status: ClassSessionStatus.COMPLETED,
                attendance: input.attendance ?? AttendanceStatus.PRESENT,
                completedAt,
                ...(input.meetingUrl ? { meetingUrl: input.meetingUrl } : {}),
              },
            },
            { new: true, runValidators: true, session },
          )
          .lean()
          .exec();
        if (!updated)
          throw new ConflictException('Class status changed concurrently');
        const exists = await this.classPayments
          .exists({ classSessionId: classId })
          .session(session);
        if (!exists) {
          await this.classPayments.create(
            [
              {
                teacherId,
                childId: updated.childId,
                courseId: updated.courseId,
                classSessionId: updated._id,
                amountCents: updated.feeCents,
                status: ClassPaymentStatus.TO_RECEIVE,
              },
            ],
            { session, ordered: true },
          );
        }
        return updated;
      });
    }

    const updated = await this.classSessions
      .findOneAndUpdate(
        { _id: classId, teacherId, status: ClassSessionStatus.SCHEDULED },
        {
          $set: {
            ...(input.status ? { status: input.status } : {}),
            ...(input.attendance ? { attendance: input.attendance } : {}),
            ...(scheduledAt ? { scheduledAt } : {}),
            ...(input.meetingUrl ? { meetingUrl: input.meetingUrl } : {}),
          },
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Class not found');
    return updated;
  }

  async cancelParentClass(user: AuthenticatedUser, classIdValue: string) {
    const parentId = this.objectId(user.id, 'user id');
    const classId = this.objectId(classIdValue, 'classId');
    const childIds = (
      await this.children
        .find({ parentId, isArchived: false })
        .select('_id')
        .lean()
        .exec()
    ).map((child) => child._id);
    const updated = await this.classSessions
      .findOneAndUpdate(
        {
          _id: classId,
          childId: { $in: childIds },
          status: ClassSessionStatus.SCHEDULED,
        },
        { $set: { status: ClassSessionStatus.CANCELLED } },
        { new: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Class not found');
    return updated;
  }

  private assertFutureTime(time: Date): void {
    if (time.getTime() <= Date.now()) {
      throw new BadRequestException('Class time must be in the future');
    }
  }

  private async assertNoClassOverlap(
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

  private async requireLessonInCourse(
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

  private isDuplicateKey(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }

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
    return this.assignments.create({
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
  }

  async listTeacherAssignments(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.assignments
      .find({ teacherId, isActive: true })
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
      .findOne({ _id: assignmentId, isActive: true })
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
    return this.quizzes.create({
      teacherId,
      courseId,
      lessonId,
      title: input.title,
      questions: input.questions.map((question) => ({
        ...question,
        points: question.points ?? 1,
      })),
    });
  }

  async listTeacherQuizzes(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.quizzes
      .find({ teacherId, isActive: true })
      .select('_id courseId lessonId title questions isActive createdAt')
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
        .find({ courseId: { $in: courseIds }, isActive: true })
        .select('_id teacherId courseId lessonId title questions createdAt')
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
      .findOne({ _id: quizId, isActive: true })
      .lean()
      .exec();
    if (!quiz) throw new NotFoundException('Quiz not found');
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

  async listParentMaterials(user: AuthenticatedUser, childIdValue?: string) {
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
    const [courses, modules] = await Promise.all([
      this.courses
        .find({ _id: { $in: courseIds }, isActive: true })
        .select('_id title')
        .lean()
        .exec(),
      this.modules
        .find({ courseId: { $in: courseIds } })
        .select('_id courseId title position')
        .sort({ position: 1 })
        .lean()
        .exec(),
    ]);
    const lessons = await this.lessons
      .find({ moduleId: { $in: modules.map((module) => module._id) } })
      .select('_id moduleId title position')
      .sort({ position: 1 })
      .lean()
      .exec();
    const resources = await this.resources
      .find({ lessonId: { $in: lessons.map((lesson) => lesson._id) } })
      .select(
        '_id lessonId title type url storageKey contentType originalName createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(1_000)
      .lean()
      .exec();
    const courseById = new Map(
      courses.map((course) => [course._id.toString(), course]),
    );
    const moduleById = new Map(
      modules.map((module) => [module._id.toString(), module]),
    );
    const lessonById = new Map(
      lessons.map((lesson) => [lesson._id.toString(), lesson]),
    );
    const childByCourse = new Map<string, string[]>();
    for (const enrollment of enrollments) {
      const key = enrollment.courseId.toString();
      const items = childByCourse.get(key) ?? [];
      items.push(enrollment.childId.toString());
      childByCourse.set(key, items);
    }
    const displayResources = await Promise.all(
      resources.map(async (resource) => {
        const { storageKey, contentType, originalName, ...displayResource } =
          resource;
        return {
          ...displayResource,
          url:
            storageKey && contentType
              ? await this.storage.createDownloadUrl(
                  storageKey,
                  contentType,
                  originalName,
                )
              : resource.url,
        };
      }),
    );
    return displayResources.flatMap((resource) => {
      const lesson = lessonById.get(resource.lessonId.toString());
      const module = lesson && moduleById.get(lesson.moduleId.toString());
      const course = module && courseById.get(module.courseId.toString());
      if (!lesson || !module || !course) return [];
      return [
        {
          ...resource,
          lesson: { id: lesson._id, title: lesson.title },
          module: { id: module._id, title: module.title },
          course: { id: course._id, title: course.title },
          childIds: childByCourse.get(course._id.toString()) ?? [],
        },
      ];
    });
  }

  async listParentAnnouncements(
    user: AuthenticatedUser,
    childIdValue?: string,
  ) {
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
    return this.getParentAnnouncements(children.map((child) => child._id));
  }

  async getParentProgress(user: AuthenticatedUser, childIdValue?: string) {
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
    if (!children.length) return { children: [], attendance: null };
    const childIds = children.map((child) => child._id);
    const enrollments = await this.enrollments
      .find({ childId: { $in: childIds }, isActive: true })
      .select('childId courseId feePerClassCents')
      .lean()
      .exec();
    const courseIds = [
      ...new Set(enrollments.map((item) => item.courseId.toString())),
    ].map((id) => id);
    const [courses, modules, sessions] = await Promise.all([
      this.courses
        .find({ _id: { $in: courseIds } })
        .select('_id title classCount')
        .lean()
        .exec(),
      this.modules
        .find({ courseId: { $in: courseIds } })
        .select('_id courseId')
        .lean()
        .exec(),
      this.classSessions
        .find({
          childId: { $in: childIds },
          status: ClassSessionStatus.COMPLETED,
        })
        .select('childId courseId lessonId attendance')
        .lean()
        .exec(),
    ]);
    const lessons = await this.lessons
      .find({ moduleId: { $in: modules.map((module) => module._id) } })
      .select('_id moduleId title position')
      .sort({ position: 1 })
      .lean()
      .exec();
    const courseById = new Map(
      courses.map((course) => [course._id.toString(), course]),
    );
    const moduleById = new Map(
      modules.map((module) => [module._id.toString(), module]),
    );
    const lessonsByCourse = new Map<string, typeof lessons>();
    for (const lesson of lessons) {
      const module = moduleById.get(lesson.moduleId.toString());
      if (!module) continue;
      const key = module.courseId.toString();
      const list = lessonsByCourse.get(key) ?? [];
      list.push(lesson);
      lessonsByCourse.set(key, list);
    }
    const progress = children.map((child) => {
      const childEnrollments = enrollments.filter(
        (enrollment) => enrollment.childId.toString() === child._id.toString(),
      );
      const childCourses = childEnrollments.flatMap((enrollment) => {
        const course = courseById.get(enrollment.courseId.toString());
        if (!course) return [];
        const courseLessons = lessonsByCourse.get(course._id.toString()) ?? [];
        const completedSessions = sessions.filter(
          (session) =>
            session.childId.toString() === child._id.toString() &&
            session.courseId.toString() === course._id.toString(),
        );
        const completedLessonIds = new Set(
          completedSessions
            .map((session) => session.lessonId?.toString())
            .filter((id): id is string => !!id),
        );
        const completedCount =
          completedLessonIds.size > 0
            ? completedLessonIds.size
            : completedSessions.length;
        const total = course.classCount ?? courseLessons.length;
        return [
          {
            courseId: course._id,
            course: course.title,
            completedClasses: completedCount,
            totalClasses: total,
            percent:
              total > 0
                ? Math.min(100, Math.round((completedCount / total) * 100))
                : 0,
            nextLesson:
              courseLessons.find(
                (lesson) => !completedLessonIds.has(lesson._id.toString()),
              ) ?? null,
          },
        ];
      });
      return {
        child: {
          id: child._id,
          firstName: child.firstName,
          lastName: child.lastName,
        },
        courses: childCourses,
      };
    });
    const recorded = sessions.filter(
      (session) => session.attendance !== AttendanceStatus.NOT_RECORDED,
    );
    const attended = recorded.filter(
      (session) =>
        session.attendance === AttendanceStatus.PRESENT ||
        session.attendance === AttendanceStatus.LATE,
    ).length;
    return {
      children: progress,
      attendance: {
        total: recorded.length,
        present: recorded.filter(
          (item) => item.attendance === AttendanceStatus.PRESENT,
        ).length,
        late: recorded.filter(
          (item) => item.attendance === AttendanceStatus.LATE,
        ).length,
        absent: recorded.filter(
          (item) => item.attendance === AttendanceStatus.ABSENT,
        ).length,
        percent: recorded.length
          ? Math.round((attended / recorded.length) * 100)
          : 0,
      },
    };
  }

  async listParentInvoices(user: AuthenticatedUser, childIdValue?: string) {
    const parentId = this.objectId(user.id, 'user id');
    const childIds = childIdValue
      ? [
          (
            await this.requireParentChild(
              parentId,
              this.objectId(childIdValue, 'childId'),
            )
          )._id,
        ]
      : (
          await this.children
            .find({ parentId, isArchived: false })
            .select('_id')
            .lean()
            .exec()
        ).map((child) => child._id);
    return this.invoices
      .find({ parentId, childId: { $in: childIds } })
      .select(
        '_id teacherId childId courseId number description amountCents currency status dueAt paidAt createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(500)
      .populate({ path: 'teacherId', select: 'name' })
      .populate({ path: 'courseId', select: 'title' })
      .lean()
      .exec();
  }

  async listTeacherInvoices(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) return [];
    return this.invoices
      .find({ teacherId, childId: { $in: childIds } })
      .select(
        '_id parentId childId courseId number description amountCents currency status dueAt paidAt createdAt',
      )
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'parentId', select: 'name email' })
      .populate({ path: 'childId', select: 'firstName lastName' })
      .populate({ path: 'courseId', select: 'title' })
      .lean()
      .exec();
  }

  async updateTeacherInvoice(
    user: AuthenticatedUser,
    invoiceIdValue: string,
    status: InvoiceStatus,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const invoiceId = this.objectId(invoiceIdValue, 'invoiceId');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) {
      throw new NotFoundException('Pending invoice not found');
    }
    if (![InvoiceStatus.PAID, InvoiceStatus.VOID].includes(status)) {
      throw new BadRequestException('Invoice status must be PAID or VOID');
    }
    const updated = await this.invoices
      .findOneAndUpdate(
        {
          _id: invoiceId,
          teacherId,
          childId: { $in: childIds },
          status: InvoiceStatus.PENDING,
        },
        {
          $set: {
            status,
            ...(status === InvoiceStatus.PAID ? { paidAt: new Date() } : {}),
          },
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Pending invoice not found');
    return updated;
  }

  async listTeacherPayments(
    user: AuthenticatedUser,
    fromValue?: string,
    limit = 100,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) {
      return {
        totals: { earnedCents: 0, receivedCents: 0, unpaidCount: 0 },
        monthly: [],
        history: [],
      };
    }
    const now = new Date();
    const from = fromValue
      ? this.date(fromValue, 'from')
      : new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const [history, monthly] = await Promise.all([
      this.classPayments
        .find({
          teacherId,
          childId: { $in: childIds },
          createdAt: { $gte: from },
        })
        .select(
          '_id childId courseId classSessionId amountCents status receivedAt createdAt',
        )
        .sort({ createdAt: -1 })
        .limit(Math.min(Math.max(limit, 1), 200))
        .populate({ path: 'childId', select: 'firstName lastName' })
        .populate({ path: 'courseId', select: 'title' })
        .lean()
        .exec(),
      this.classPayments.aggregate<{
        _id: { year: number; month: number };
        earnedCents: number;
        receivedCents: number;
        unpaidCount: number;
      }>([
        {
          $match: {
            teacherId,
            childId: { $in: childIds },
            createdAt: { $gte: from },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' },
            },
            earnedCents: { $sum: '$amountCents' },
            receivedCents: {
              $sum: {
                $cond: [
                  { $eq: ['$status', ClassPaymentStatus.RECEIVED] },
                  '$amountCents',
                  0,
                ],
              },
            },
            unpaidCount: {
              $sum: {
                $cond: [
                  { $eq: ['$status', ClassPaymentStatus.TO_RECEIVE] },
                  1,
                  0,
                ],
              },
            },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),
    ]);
    const totals = monthly.reduce(
      (acc, payment) => ({
        earnedCents: acc.earnedCents + payment.earnedCents,
        receivedCents: acc.receivedCents + payment.receivedCents,
        unpaidCount: acc.unpaidCount + payment.unpaidCount,
      }),
      { earnedCents: 0, receivedCents: 0, unpaidCount: 0 },
    );
    return { totals, monthly, history };
  }

  async updateTeacherPayment(
    user: AuthenticatedUser,
    paymentIdValue: string,
    status: ClassPaymentStatus,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const paymentId = this.objectId(paymentIdValue, 'paymentId');
    const childIds = await this.activeTeacherChildIds(teacherId);
    if (childIds.length === 0) {
      throw new NotFoundException('Payment record not found');
    }
    const updated = await this.classPayments
      .findOneAndUpdate(
        {
          _id: paymentId,
          teacherId,
          childId: { $in: childIds },
        },
        {
          $set: {
            status,
            ...(status === ClassPaymentStatus.RECEIVED
              ? { receivedAt: new Date() }
              : {}),
          },
          ...(status === ClassPaymentStatus.TO_RECEIVE
            ? { $unset: { receivedAt: 1 } }
            : {}),
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Payment record not found');
    return updated;
  }

  async createAnnouncement(
    user: AuthenticatedUser,
    input: {
      courseId?: string;
      targetChildIds?: string[];
      title: string;
      message: string;
    },
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const courseId = input.courseId
      ? this.objectId(input.courseId, 'courseId')
      : undefined;
    if (courseId) await this.requireTeacherCourse(teacherId, courseId);
    const targetChildIds = [...new Set(input.targetChildIds ?? [])].map((id) =>
      this.objectId(id, 'targetChildId'),
    );
    if (targetChildIds.length) {
      const [linked, enrolled] = await Promise.all([
        this.teacherStudents.countDocuments({
          teacherId,
          childId: { $in: targetChildIds },
          isActive: true,
        }),
        courseId
          ? this.enrollments.countDocuments({
              teacherId,
              courseId,
              childId: { $in: targetChildIds },
              isActive: true,
            })
          : Promise.resolve(targetChildIds.length),
      ]);
      if (
        linked !== targetChildIds.length ||
        enrolled !== targetChildIds.length
      ) {
        throw new NotFoundException(
          'One or more students are not linked to you',
        );
      }
    }
    return this.announcements.create({
      teacherId,
      courseId,
      targetChildIds,
      isTargeted: targetChildIds.length > 0,
      title: input.title,
      message: input.message,
    });
  }

  async listTeacherAnnouncements(user: AuthenticatedUser, limit = 100) {
    const teacherId = this.objectId(user.id, 'user id');
    return this.announcements
      .find({ teacherId })
      .select(
        '_id courseId targetChildIds title message isPublished publishedAt createdAt',
      )
      .sort({ publishedAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .populate({ path: 'courseId', select: 'title' })
      .lean()
      .exec();
  }

  private async getParentAnnouncements(childIds: Id[]) {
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

  // ---- Teacher content: editing and deleting modules, assignments, quizzes
  // and announcements. Every method checks that the signed-in teacher owns the
  // item (through its course for modules) before changing it.

  private async requireTeacherModule(teacherId: Id, moduleId: Id) {
    const module = await this.modules.findById(moduleId).lean().exec();
    if (!module) throw new NotFoundException('Module not found');
    await this.requireTeacherCourse(teacherId, module.courseId);
    return module;
  }

  async updateModule(
    user: AuthenticatedUser,
    moduleIdValue: string,
    input: UpdateModuleDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const moduleId = this.objectId(moduleIdValue, 'moduleId');
    const module = await this.requireTeacherModule(teacherId, moduleId);
    try {
      const updated = await this.modules
        .findOneAndUpdate(
          { _id: moduleId, courseId: module.courseId },
          { $set: input },
          { new: true, runValidators: true },
        )
        .lean()
        .exec();
      if (!updated) throw new NotFoundException('Module not found');
      return updated;
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException('A module already uses that position');
      }
      throw error;
    }
  }

  /**
   * Deletes a module with its lessons and their resources. Refused while any of
   * those lessons is still used by an active assignment or quiz, or by a class
   * that has not happened yet, so learners never lose work they can see.
   */
  async deleteModule(user: AuthenticatedUser, moduleIdValue: string) {
    const teacherId = this.objectId(user.id, 'user id');
    const moduleId = this.objectId(moduleIdValue, 'moduleId');
    const module = await this.requireTeacherModule(teacherId, moduleId);
    const storageKeys = await this.inTransaction(async (session) => {
      const lessons = await this.lessons
        .find({ moduleId })
        .select('_id expectedImageKey')
        .session(session)
        .lean()
        .exec();
      const lessonIds = lessons.map((lesson) => lesson._id);
      const resources = lessonIds.length
        ? await this.resources
            .find({ lessonId: { $in: lessonIds } })
            .select('storageKey')
            .session(session)
            .lean()
            .exec()
        : [];
      if (lessonIds.length) {
        const [assignments, quizzes, upcomingClasses] = await Promise.all([
          this.assignments
            .countDocuments({ lessonId: { $in: lessonIds }, isActive: true })
            .session(session),
          this.quizzes
            .countDocuments({ lessonId: { $in: lessonIds }, isActive: true })
            .session(session),
          this.classSessions
            .countDocuments({
              lessonId: { $in: lessonIds },
              status: ClassSessionStatus.SCHEDULED,
            })
            .session(session),
        ]);
        if (assignments + quizzes + upcomingClasses > 0) {
          throw new ConflictException(
            'This module has classes that are still used by assignments, quizzes or scheduled sessions. Delete or move those first.',
          );
        }
        await this.resources.deleteMany(
          { lessonId: { $in: lessonIds } },
          { session },
        );
        await this.lessons.deleteMany({ moduleId }, { session });
      }
      await this.modules.deleteOne(
        { _id: moduleId, courseId: module.courseId },
        { session },
      );
      return [
        ...resources.map((resource) => resource.storageKey),
        ...lessons.map((lesson) => lesson.expectedImageKey),
      ].filter((key): key is string => Boolean(key));
    });
    // Stored files go only after the delete has committed. A file that fails to
    // delete is left behind rather than failing a delete that already happened.
    await Promise.allSettled(
      storageKeys.map((key) => this.storage.deleteObject(key)),
    );
    return { success: true };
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

  async updateAnnouncement(
    user: AuthenticatedUser,
    announcementIdValue: string,
    input: UpdateAnnouncementDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const announcementId = this.objectId(announcementIdValue, 'announcementId');
    const updated = await this.announcements
      .findOneAndUpdate(
        { _id: announcementId, teacherId },
        { $set: input },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Announcement not found');
    return updated;
  }

  async deleteAnnouncement(
    user: AuthenticatedUser,
    announcementIdValue: string,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const announcementId = this.objectId(announcementIdValue, 'announcementId');
    const result = await this.announcements.deleteOne({
      _id: announcementId,
      teacherId,
    });
    if (result.deletedCount === 0) {
      throw new NotFoundException('Announcement not found');
    }
    return { success: true };
  }
}
