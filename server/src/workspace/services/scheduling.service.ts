import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../../common/http-error';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { EnrollChildDto } from '../dto/workspace.dto';
import { ClassSessionStatus } from '../schemas/class-session.schema';
import { type Id, zonedParts, zonedDateTimeToUtc } from './workspace-time';
import { WorkspaceDomain } from './workspace-domain';

/** Course enrollment with weekly schedules, and teacher availability slots. */
/** Returns a settled value, or rethrows its error. */
function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === 'rejected') throw result.reason;
  return result.value;
}

export class SchedulingService extends WorkspaceDomain {
  async enrollChild(
    user: AuthenticatedUser,
    childIdValue: string,
    input: EnrollChildDto,
  ) {
    const teacherId = this.objectId(user.id, 'user id');
    const childId = this.objectId(childIdValue, 'childId');
    const courseId = this.objectId(input.courseId, 'courseId');

    // These reads don't depend on each other, so they share one round trip to the database.
    // Errors are still reported in the order the checks are listed.
    const [
      childResult,
      courseResult,
      existingResult,
      teacherResult,
      modulesResult,
    ] = await Promise.allSettled([
      this.requireTeacherChild(teacherId, childId),
      this.requireTeacherCourse(teacherId, courseId),
      this.enrollments.exists({ childId, courseId, isActive: true }),
      this.teachers
        .findOne({ _id: teacherId, isActive: true })
        .select('meetingUrl timeZone currency')
        .lean()
        .exec(),
      this.modules
        .find({ courseId })
        .select('_id position')
        .sort({ position: 1, _id: 1 })
        .lean()
        .exec(),
    ]);
    const child = settled(childResult);
    const course = settled(courseResult);
    if (!course.isActive) throw new ConflictException('Course is archived');
    if (settled(existingResult)) {
      throw new ConflictException('Student is already enrolled');
    }

    const modules = settled(modulesResult);
    const lessons = modules.length
      ? await this.lessons
          .find({ moduleId: { $in: modules.map((module) => module._id) } })
          .select('_id title position')
          .sort({ position: 1, _id: 1 })
          .lean()
          .exec()
      : [];
    const classCount = course.classCount ?? lessons.length;
    if (classCount < 1) {
      throw new BadRequestException(
        'Add at least one lesson or set the course class count before enrolling students',
      );
    }

    const teacher = settled(teacherResult);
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
      // One insert for every class (and one for their audit rows) instead of a save per class:
      // a 24-class course used to take ~50 sequential round trips here.
      const classes = await this.classSessions.insertMany(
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
      .select(
        '_id dayOfWeek startMinute endMinute timeZone startDate endDate createdAt',
      )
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
    const startDate = input.startDate
      ? parseDate(input.startDate, 'startDate')
      : undefined;
    const endDate = input.endDate
      ? parseDate(input.endDate, 'endDate')
      : startDate;
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException('endDate must be on or after startDate');
    }
    if (
      startDate &&
      startDate <
        new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`)
    ) {
      throw new BadRequestException('Availability dates cannot be in the past');
    }

    let dayOfWeeks = [
      ...new Set(
        input.dayOfWeeks?.length
          ? input.dayOfWeeks
          : input.dayOfWeek !== undefined
            ? [input.dayOfWeek]
            : [],
      ),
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
      return (
        leftStart <= (rightEnd ?? rightStart) &&
        rightStart <= (leftEnd ?? leftStart)
      );
    };
    const overlap = existing.find(
      (slot) =>
        dayOfWeeks.includes(slot.dayOfWeek) &&
        input.startMinute < slot.endMinute &&
        input.endMinute > slot.startMinute &&
        datesOverlap(startDate, endDate, slot.startDate, slot.endDate),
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
}
