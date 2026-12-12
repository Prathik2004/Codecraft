import { Router, type Request, type RequestHandler } from 'express';
import { authenticate, requireRoles } from '../auth/auth.middleware';
import { accountWriteLimiter } from '../common/security/rate-limits';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { asyncHandler } from '../common/async-handler';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '../common/http-error';
import {
  ChildModel,
  ClassSessionModel,
  CourseModuleModel,
  LessonModel,
  LessonResourceModel,
  LiveChatMessageModel,
  LiveClassRecordModel,
  LiveSessionEventModel,
  LiveTranscriptLineModel,
  LiveWhiteboardSnapshotModel,
  TeacherModel,
} from '../db/models';
import { S3Storage } from '../storage/s3-storage';
import { UserRole } from '../users/schemas/user.schema';
import { ClassSessionStatus } from '../workspace/schemas/class-session.schema';
import {
  assignPreparedWork,
  listPreparedWork,
  parseDueAt,
  parseWorkKind,
} from './class-work';
import { buildIceServers } from './ice-servers';
import { suggestAttendance } from './live-attendance';
import { resolveLiveAccess, type LiveAccess } from './live-access';
import { LiveParticipantRole } from './schemas/live-session-event.schema';
import {
  MAX_SNAPSHOT_CHARS,
  MAX_SNAPSHOTS_PER_CLASS,
} from './schemas/live-whiteboard-snapshot.schema';

export const liveRouter = Router();

// A valid access token, then the shared per-account cap on writes (reads are not counted).
const signedIn: RequestHandler[] = [authenticate, accountWriteLimiter];
const storage = new S3Storage();
const SNAPSHOT_IMAGE = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;

function classIdOf(request: Request): string {
  const value = request.params.classId;
  if (typeof value !== 'string' || !value) {
    throw new BadRequestException('classId is required');
  }
  return value;
}

function userOf(request: Request): AuthenticatedUser {
  if (!request.user) throw new NotFoundException('Class not found');
  return request.user;
}

/** Teachers see everything about their class; a parent sees the class record but not as observer. */
function requireTeacher(access: LiveAccess) {
  if (access.role !== LiveParticipantRole.TEACHER) {
    throw new NotFoundException('Class not found');
  }
}

/** A short-lived link to a stored file; falls back to the saved URL when storage is not set up. */
async function downloadUrl(
  key: string | undefined,
  contentType: string | undefined,
  fileName: string | undefined,
  fallback?: string,
) {
  if (!key || !contentType) return fallback;
  try {
    return await storage.createDownloadUrl(key, contentType, fileName);
  } catch {
    return fallback;
  }
}

/**
 * What the class room page needs before it connects: who you are in the room, who you will meet,
 * whether the room is open yet, and the STUN/TURN servers to use.
 */
liveRouter.get(
  '/classes/:classId',
  signedIn,
  asyncHandler(async (req, res) => {
    const user = userOf(req);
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
  signedIn,
  requireRoles(UserRole.TEACHER),
  asyncHandler(async (req, res) => {
    const access = await resolveLiveAccess(userOf(req), classIdOf(req));
    requireTeacher(access);
    const events = await LiveSessionEventModel.find({
      classSessionId: access.classSession.id,
    })
      .select('role type at')
      .sort({ at: 1 })
      .limit(2_000)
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

/**
 * The lesson panel: the class's lesson (or another lesson of the same course, `?lessonId=`) with its
 * slides, documents and links, plus the course's lesson list so the teacher can switch.
 */
liveRouter.get(
  '/classes/:classId/lesson',
  signedIn,
  asyncHandler(async (req, res) => {
    const access = await resolveLiveAccess(userOf(req), classIdOf(req));
    const modules = await CourseModuleModel.find({
      courseId: access.classSession.courseId,
    })
      .select('_id title position')
      .sort({ position: 1 })
      .lean()
      .exec();
    const lessons = modules.length
      ? await LessonModel.find({ moduleId: { $in: modules.map((m) => m._id) } })
          .select('_id moduleId title position')
          .lean()
          .exec()
      : [];
    const modulePosition = new Map(
      modules.map((module) => [String(module._id), module.position]),
    );
    lessons.sort(
      (a, b) =>
        (modulePosition.get(String(a.moduleId)) ?? 0) -
          (modulePosition.get(String(b.moduleId)) ?? 0) ||
        a.position - b.position,
    );

    const requested =
      typeof req.query.lessonId === 'string' ? req.query.lessonId : undefined;
    const lessonId = requested ?? access.classSession.lessonId;
    if (
      lessonId &&
      !lessons.some((lesson) => String(lesson._id) === lessonId)
    ) {
      throw new NotFoundException('Lesson not found in this course');
    }
    const lesson = lessonId
      ? await LessonModel.findById(lessonId)
          .select(
            '_id title objectives homeworkInstruction expectedResult expectedImageKey expectedImageContentType expectedImageName starterCode codingLanguage',
          )
          .lean()
          .exec()
      : null;
    const resources = lesson
      ? await LessonResourceModel.find({ lessonId: lesson._id })
          .select('_id title type url storageKey contentType originalName')
          .sort({ createdAt: -1 })
          .lean()
          .exec()
      : [];

    res.json({
      lessons: lessons.map((item) => ({
        id: String(item._id),
        title: item.title,
      })),
      classLessonId: access.classSession.lessonId ?? null,
      lesson: lesson
        ? {
            id: String(lesson._id),
            title: lesson.title,
            objectives: lesson.objectives,
            homeworkInstruction: lesson.homeworkInstruction,
            expectedResult: lesson.expectedResult,
            expectedImageUrl: await downloadUrl(
              lesson.expectedImageKey,
              lesson.expectedImageContentType,
              lesson.expectedImageName,
            ),
            starterCode: lesson.starterCode,
            codingLanguage: lesson.codingLanguage,
            resources: await Promise.all(
              resources.map(async (resource) => ({
                id: String(resource._id),
                title: resource.title,
                type: resource.type,
                contentType: resource.contentType,
                url: await downloadUrl(
                  resource.storageKey,
                  resource.contentType,
                  resource.originalName,
                  resource.url,
                ),
              })),
            ),
          }
        : null,
    });
  }),
);

/** Saves a picture of the whiteboard (when the teacher clears it, ends the class, or asks to). */
liveRouter.post(
  '/classes/:classId/whiteboard-snapshots',
  signedIn,
  requireRoles(UserRole.TEACHER),
  asyncHandler(async (req, res) => {
    const user = userOf(req);
    const access = await resolveLiveAccess(user, classIdOf(req));
    requireTeacher(access);
    const body = (req.body ?? {}) as { image?: unknown; reason?: unknown };
    const reason = ['CLEARED', 'ENDED', 'MANUAL'].includes(String(body.reason))
      ? (body.reason as 'CLEARED' | 'ENDED' | 'MANUAL')
      : 'MANUAL';
    if (
      typeof body.image !== 'string' ||
      body.image.length > MAX_SNAPSHOT_CHARS ||
      !SNAPSHOT_IMAGE.test(body.image)
    ) {
      throw new BadRequestException(
        'The whiteboard picture must be a PNG, WebP or JPEG under 900 KB',
      );
    }
    const count = await LiveWhiteboardSnapshotModel.countDocuments({
      classSessionId: access.classSession.id,
    });
    if (count >= MAX_SNAPSHOTS_PER_CLASS) {
      throw new ConflictException(
        `A class can keep up to ${MAX_SNAPSHOTS_PER_CLASS} whiteboard pictures`,
      );
    }
    const snapshot = await LiveWhiteboardSnapshotModel.create({
      classSessionId: access.classSession.id,
      image: body.image,
      reason,
      takenAt: new Date(),
      createdBy: user.id,
    });
    res
      .status(201)
      .json({ id: String(snapshot._id), takenAt: snapshot.takenAt });
  }),
);

/**
 * Everything the class left behind. The teacher sees it all: who joined when, tab switches, notes,
 * agenda, the code written together and whiteboard pictures. The parent's (and so the student's)
 * view is only the chat and the transcript; the rest is not even read for them.
 */
liveRouter.get(
  '/classes/:classId/timeline',
  signedIn,
  asyncHandler(async (req, res) => {
    const access = await resolveLiveAccess(userOf(req), classIdOf(req));
    const classSessionId = access.classSession.id;
    const isTeacher = access.role === LiveParticipantRole.TEACHER;
    const [chat, transcript, teacher, child] = await Promise.all([
      LiveChatMessageModel.find({ classSessionId })
        .select('userId senderName role text createdAt')
        .sort({ createdAt: 1 })
        .limit(1_000)
        .lean()
        .exec(),
      LiveTranscriptLineModel.find({ classSessionId })
        .select('speakerName role text at')
        .sort({ at: 1 })
        .limit(5_000)
        .lean()
        .exec(),
      TeacherModel.findById(access.classSession.teacherId)
        .select('name')
        .lean()
        .exec(),
      ChildModel.findById(access.classSession.childId)
        .select('firstName lastName')
        .lean()
        .exec(),
    ]);
    const shared = {
      role: access.role,
      classSession: access.classSession,
      teacherName: teacher?.name ?? 'Teacher',
      studentName: child
        ? `${child.firstName} ${child.lastName}`.trim()
        : 'Student',
      chat: chat.map((message) => ({
        id: String(message._id),
        senderName: message.senderName,
        role: message.role,
        text: message.text,
        sentAt: message.createdAt,
      })),
      transcript: transcript.map((line) => ({
        id: String(line._id),
        speakerName: line.speakerName,
        role: line.role,
        text: line.text,
        at: line.at,
      })),
    };
    if (!isTeacher) {
      res.json({ ...shared, restricted: true });
      return;
    }
    const [events, record, snapshots] = await Promise.all([
      LiveSessionEventModel.find({ classSessionId })
        .select('role type at')
        .sort({ at: 1 })
        .limit(2_000)
        .lean()
        .exec(),
      LiveClassRecordModel.findOne({ classSessionId })
        .select('notes agenda finalCode codeLanguage')
        .lean()
        .exec(),
      LiveWhiteboardSnapshotModel.find({ classSessionId })
        .select('image reason takenAt')
        .sort({ takenAt: 1 })
        .limit(MAX_SNAPSHOTS_PER_CLASS)
        .lean()
        .exec(),
    ]);
    res.json({
      ...shared,
      restricted: false,
      attendance: suggestAttendance(events, access.classSession.scheduledAt),
      events: events.map((event) => ({
        role: event.role,
        type: event.type,
        at: event.at,
      })),
      notes: record?.notes ?? '',
      agenda: record?.agenda ?? [],
      code: record?.finalCode ?? '',
      codeLanguage: record?.codeLanguage ?? null,
      whiteboards: snapshots.map((snapshot) => ({
        id: String(snapshot._id),
        image: snapshot.image,
        reason: snapshot.reason,
        takenAt: snapshot.takenAt,
      })),
    });
  }),
);

/**
 * Homework and assessments the teacher prepared for this course, this class's lesson first, each
 * saying whether this class's student already has it.
 */
liveRouter.get(
  '/classes/:classId/prepared-work',
  signedIn,
  requireRoles(UserRole.TEACHER),
  asyncHandler(async (req, res) => {
    const access = await resolveLiveAccess(userOf(req), classIdOf(req));
    requireTeacher(access);
    const { teacherId, courseId, childId, lessonId } = access.classSession;
    const items = await listPreparedWork({ teacherId, courseId, childId });
    items.sort(
      (a, b) =>
        Number(b.lessonId === lessonId) - Number(a.lessonId === lessonId),
    );
    res.json({ lessonId: lessonId ?? null, items });
  }),
);

/** Assigns one prepared homework or assessment to this class's student. */
liveRouter.post(
  '/classes/:classId/assign-work',
  signedIn,
  requireRoles(UserRole.TEACHER),
  asyncHandler(async (req, res) => {
    const access = await resolveLiveAccess(userOf(req), classIdOf(req));
    requireTeacher(access);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { teacherId, courseId, childId, id } = access.classSession;
    res.status(201).json(
      await assignPreparedWork({
        teacherId,
        courseId,
        childId,
        classSessionId: id,
        kind: parseWorkKind(body.kind),
        templateId: body.templateId,
        dueAt: parseDueAt(body.dueAt),
      }),
    );
  }),
);
