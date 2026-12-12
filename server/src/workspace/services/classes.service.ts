import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../common/http-error';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { ClassPaymentStatus } from '../schemas/class-payment.schema';
import {
  AttendanceStatus,
  ClassSessionStatus,
} from '../schemas/class-session.schema';
import {
  type DateRange,
  zonedParts,
  zonedDateTimeToUtc,
} from './workspace-time';
import { WorkspaceDomain } from './workspace-domain';

/** Class sessions: listing, creating, booking, rescheduling and cancelling. */
export class ClassesService extends WorkspaceDomain {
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
          slot.startDate &&
          localDate <
            new Date(
              slot.startDate.toISOString().slice(0, 10) + 'T00:00:00.000Z',
            )
        )
          continue;
        if (
          slot.endDate &&
          localDate >
            new Date(slot.endDate.toISOString().slice(0, 10) + 'T23:59:59.999Z')
        )
          continue;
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
      const localDate = new Date(
        Date.UTC(local.year, local.month - 1, local.day),
      );
      if (
        slot.startDate &&
        localDate <
          new Date(slot.startDate.toISOString().slice(0, 10) + 'T00:00:00.000Z')
      )
        return false;
      if (
        slot.endDate &&
        localDate >
          new Date(slot.endDate.toISOString().slice(0, 10) + 'T23:59:59.999Z')
      )
        return false;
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
}
