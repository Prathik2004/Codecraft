import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { SubmissionStatus } from '../schemas/assignment-submission.schema';
import { ClassPaymentStatus } from '../schemas/class-payment.schema';
import {
  AttendanceStatus,
  ClassSessionStatus,
} from '../schemas/class-session.schema';
import { InvoiceStatus } from '../schemas/invoice.schema';
import { WorkspaceDomain } from './workspace-domain';

/** Dashboard summaries for teachers and parents. */
export class OverviewService extends WorkspaceDomain {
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
          .find({
            ...this.visibleQuizFilter(childIds),
            courseId: { $in: courseIds },
          })
          .select('_id courseId isTargeted targetChildIds')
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
            this.quizIsForChild(quiz, child._id.toString()) &&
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
}
