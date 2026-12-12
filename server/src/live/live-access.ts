import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { ForbiddenException, NotFoundException } from '../common/http-error';
import { ChildModel, ClassSessionModel } from '../db/models';
import { UserRole } from '../users/schemas/user.schema';
import { ClassSessionStatus } from '../workspace/schemas/class-session.schema';
import { LiveParticipantRole } from './schemas/live-session-event.schema';

/** The room opens this long before the class starts. */
export const JOIN_OPENS_MINUTES_BEFORE = 30;
/** And stays open this long after the scheduled end, for classes that run over. */
export const JOIN_CLOSES_MINUTES_AFTER = 60;

export interface LiveClassSummary {
  id: string;
  title?: string;
  number?: number;
  scheduledAt: Date;
  durationMinutes: number;
  teacherId: string;
  childId: string;
  courseId: string;
  lessonId?: string;
}

export interface LiveAccess {
  role: LiveParticipantRole;
  /** The name shown in the room: the teacher's own, or the child's (who joins on the parent's login). */
  displayName: string;
  classSession: LiveClassSummary;
  opensAt: Date;
  closesAt: Date;
}

export function joinWindow(scheduledAt: Date, durationMinutes: number) {
  return {
    opensAt: new Date(
      scheduledAt.getTime() - JOIN_OPENS_MINUTES_BEFORE * 60_000,
    ),
    closesAt: new Date(
      scheduledAt.getTime() +
        (durationMinutes + JOIN_CLOSES_MINUTES_AFTER) * 60_000,
    ),
  };
}

/**
 * Decides whether a user may enter a class's live room, and as whom. Only the class's teacher and
 * the parent of the class's child get in; everyone else gets the same "not found" so class ids
 * cannot be probed. The parent's login is how the child joins.
 */
export async function resolveLiveAccess(
  user: AuthenticatedUser,
  classId: string,
  options: { requireOpen?: boolean; now?: Date; observe?: boolean } = {},
): Promise<LiveAccess> {
  if (typeof classId !== 'string' || !classId || classId.length > 64) {
    throw new NotFoundException('Class not found');
  }
  const session = await ClassSessionModel.findById(classId)
    .select(
      'teacherId childId courseId lessonId title number scheduledAt durationMinutes status',
    )
    .lean()
    .exec();
  if (!session) throw new NotFoundException('Class not found');

  let role: LiveParticipantRole | null = null;
  let displayName = user.name;
  if (user.role === UserRole.TEACHER && session.teacherId === user.id) {
    role = LiveParticipantRole.TEACHER;
  } else if (user.role === UserRole.PARENT) {
    const child = await ChildModel.findOne({
      _id: session.childId,
      parentId: user.id,
    })
      .select('firstName lastName')
      .lean()
      .exec();
    if (child) {
      role = LiveParticipantRole.STUDENT;
      displayName = `${child.firstName} ${child.lastName}`.trim() || user.name;
    }
  }
  if (!role) throw new NotFoundException('Class not found');
  // Only the child's parent may watch quietly; the teacher always joins as the teacher.
  if (options.observe) {
    if (role !== LiveParticipantRole.STUDENT) {
      throw new ForbiddenException('Only the parent can watch a class quietly');
    }
    role = LiveParticipantRole.OBSERVER;
    displayName = user.name;
  }

  const { opensAt, closesAt } = joinWindow(
    session.scheduledAt,
    session.durationMinutes,
  );
  if (options.requireOpen) {
    if (session.status !== ClassSessionStatus.SCHEDULED) {
      throw new ForbiddenException('This class is no longer scheduled');
    }
    const now = options.now ?? new Date();
    if (now < opensAt) {
      throw new ForbiddenException(
        `The class room opens ${JOIN_OPENS_MINUTES_BEFORE} minutes before the class starts`,
      );
    }
    if (now > closesAt) {
      throw new ForbiddenException('This class has ended');
    }
  }

  return {
    role,
    displayName,
    classSession: {
      id: String(session._id),
      title: session.title,
      number: session.number,
      scheduledAt: session.scheduledAt,
      durationMinutes: session.durationMinutes,
      teacherId: session.teacherId,
      childId: session.childId,
      courseId: session.courseId,
      lessonId: session.lessonId,
    },
    opensAt,
    closesAt,
  };
}
