import { Router, type Request } from 'express';
import { authenticate, requireRoles } from '../auth/auth.middleware';
import { asyncHandler } from '../common/async-handler';
import { BadRequestException, NotFoundException } from '../common/http-error';
import {
  ChildModel,
  ClassSessionModel,
  LiveSessionEventModel,
  TeacherModel,
} from '../db/models';
import { UserRole } from '../users/schemas/user.schema';
import { ClassSessionStatus } from '../workspace/schemas/class-session.schema';
import { buildIceServers } from './ice-servers';
import { suggestAttendance } from './live-attendance';
import { resolveLiveAccess } from './live-access';
import { LiveParticipantRole } from './schemas/live-session-event.schema';

export const liveRouter = Router();

function classIdOf(request: Request): string {
  const value = request.params.classId;
  if (typeof value !== 'string' || !value) {
    throw new BadRequestException('classId is required');
  }
  return value;
}

/**
 * What the class room page needs before it connects: who you are in the room, who you will meet,
 * whether the room is open yet, and the STUN/TURN servers to use.
 */
liveRouter.get(
  '/classes/:classId',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = req.user;
    if (!user) throw new NotFoundException('Class not found');
    const access = await resolveLiveAccess(user, classIdOf(req));
    const session = await ClassSessionModel.findById(access.classSession.id)
      .select('status courseId')
      .populate<{ courseId: { title?: string } | null }>('courseId', 'title')
      .lean()
      .exec();
    const [teacher, child] = await Promise.all([
      TeacherModel.findById(access.classSession.teacherId)
        .select('name')
        .lean()
        .exec(),
      ChildModel.findById(access.classSession.childId)
        .select('firstName lastName')
        .lean()
        .exec(),
    ]);
    const now = new Date();
    const status = session?.status ?? ClassSessionStatus.CANCELLED;
    res.json({
      role: access.role,
      classSession: {
        ...access.classSession,
        status,
        courseTitle: session?.courseId?.title,
      },
      teacherName: teacher?.name ?? 'Teacher',
      studentName: child
        ? `${child.firstName} ${child.lastName}`.trim()
        : 'Student',
      opensAt: access.opensAt,
      closesAt: access.closesAt,
      isOpen:
        status === ClassSessionStatus.SCHEDULED &&
        now >= access.opensAt &&
        now <= access.closesAt,
      hasEnded: now > access.closesAt,
      iceServers: buildIceServers(user.id),
    });
  }),
);

/** The teacher's suggested attendance for the class, worked out from when the student was in the room. */
liveRouter.get(
  '/classes/:classId/attendance',
  authenticate,
  requireRoles(UserRole.TEACHER),
  asyncHandler(async (req, res) => {
    const user = req.user;
    if (!user) throw new NotFoundException('Class not found');
    const access = await resolveLiveAccess(user, classIdOf(req));
    if (access.role !== LiveParticipantRole.TEACHER) {
      throw new NotFoundException('Class not found');
    }
    const events = await LiveSessionEventModel.find({
      classSessionId: access.classSession.id,
    })
      .select('role type at')
      .sort({ at: 1 })
      .limit(1_000)
      .lean()
      .exec();
    res.json({
      ...suggestAttendance(events, access.classSession.scheduledAt),
      events: events.map((event) => ({
        role: event.role,
        type: event.type,
        at: event.at,
      })),
    });
  }),
);
