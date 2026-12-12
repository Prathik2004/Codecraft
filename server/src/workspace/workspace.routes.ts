import {
  listPreparedWork,
  parseWorkKind,
  removePreparedWork,
} from '../live/class-work';
import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import { asyncHandler } from '../common/async-handler';
import {
  BadRequestException,
  PayloadTooLargeException,
} from '../common/http-error';
import { validateBody } from '../common/validate-body';
import { authenticate, requireRoles } from '../auth/auth.middleware';
import { UserRole } from '../users/schemas/user.schema';
import {
  BookClassDto,
  CreateAnnouncementDto,
  CreateAssignmentDto,
  CreateAvailabilityDto,
  CreateChildDto,
  CreateClassDto,
  CreateCourseDto,
  CreateLessonDto,
  CreateModuleDto,
  CreateQuizDto,
  CreateResourceDto,
  CreateStudentDto,
  EnrollChildDto,
  EvaluateSubmissionDto,
  LinkTeacherDto,
  MarkPaymentDto,
  SubmitAssignmentDto,
  SubmitQuizDto,
  UpdateChildDto,
  UpdateClassDto,
  UpdateCourseDto,
  UpdateAnnouncementDto,
  UpdateAssignmentDto,
  UpdateInvoiceStatusDto,
  UpdateLessonDto,
  UpdateModuleDto,
  UpdateQuizDto,
  UpdateTeacherProfileDto,
  UploadLessonAssetDto,
} from './dto/workspace.dto';
import { WorkspaceService } from './workspace.service';
import { SubmissionStatus } from './schemas/assignment-submission.schema';
import { InvoiceStatus } from './schemas/invoice.schema';
import { MAX_LESSON_ASSET_BYTES } from '../storage/lesson-asset';
import {
  accountWriteLimiter,
  emailSendLimiter,
  uploadLimiter,
} from '../common/security/rate-limits';

const service = new WorkspaceService(mongoose.connection);
export const workspaceRouter = Router();
const parseLessonAsset = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_LESSON_ASSET_BYTES,
    files: 1,
    fields: 10,
    fieldSize: 16 * 1024,
    parts: 12,
  },
}).single('file');

// Every workspace route: a valid access token, then a per-account cap on writes.
const signedIn: RequestHandler[] = [authenticate, accountWriteLimiter];
const teacherOnly = requireRoles(UserRole.TEACHER);
const parentOnly = requireRoles(UserRole.PARENT);

function user(request: Request) {
  if (!request.user)
    throw new BadRequestException('Authenticated user is required');
  return request.user;
}

function param(request: Request, name: string): string {
  const value = request.params[name];
  if (typeof value !== 'string') {
    throw new BadRequestException(`${name} is required`);
  }
  return value;
}

function limitValue(value: unknown, fallback = 100): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new BadRequestException('limit must be a positive integer');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 200) {
    throw new BadRequestException('limit must be between 1 and 200');
  }
  return parsed;
}

function dateValue(value: unknown, name: string): Date | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'string' ||
    !Number.isFinite(new Date(value).getTime())
  ) {
    throw new BadRequestException(`${name} must be a valid date`);
  }
  return new Date(value);
}

function stringValue(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${name} is required`);
  }
  return value;
}

function lessonAssetUpload(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  parseLessonAsset(request, response, (error) => {
    if (error instanceof multer.MulterError) {
      next(
        error.code === 'LIMIT_FILE_SIZE'
          ? new PayloadTooLargeException(
              'The file is too large. Maximum allowed size is 25 MB.',
            )
          : new BadRequestException('Invalid file upload request.'),
      );
      return;
    }
    if (error) {
      next(error);
      return;
    }
    next();
  });
}

function homeworkStatus(
  value: unknown,
): SubmissionStatus | 'PENDING' | undefined {
  if (value === undefined) return undefined;
  if (value === 'PENDING') return 'PENDING';
  if (value === SubmissionStatus.SUBMITTED) return SubmissionStatus.SUBMITTED;
  if (value === SubmissionStatus.EVALUATED) return SubmissionStatus.EVALUATED;
  throw new BadRequestException(
    'status must be PENDING, SUBMITTED, or EVALUATED',
  );
}

function route(
  path: string,
  roles: RequestHandler,
  handler: (request: Request) => Promise<unknown>,
) {
  workspaceRouter.get(
    path,
    signedIn,
    roles,
    asyncHandler(async (request, response) => {
      response.json(await handler(request));
    }),
  );
}

workspaceRouter.get(
  '/teacher/dashboard',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(await service.teacherOverview(user(req)));
  }),
);
route('/teacher/profile', teacherOnly, (req) =>
  service.getTeacherProfile(user(req)),
);
workspaceRouter.patch(
  '/teacher/profile',
  signedIn,
  teacherOnly,
  validateBody(UpdateTeacherProfileDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateTeacherProfile(
        user(req),
        req.body as UpdateTeacherProfileDto,
      ),
    );
  }),
);
workspaceRouter.post(
  '/teacher/onboarding/complete',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(await service.completeTeacherOnboarding(user(req)));
  }),
);
workspaceRouter.get(
  '/parent/dashboard',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.parentOverview(
        user(req),
        typeof req.query.childId === 'string' ? req.query.childId : undefined,
      ),
    );
  }),
);

route('/teacher/students', teacherOnly, (req) =>
  service.listTeacherStudents(user(req), limitValue(req.query.limit)),
);
workspaceRouter.post(
  '/teacher/students',
  signedIn,
  teacherOnly,
  emailSendLimiter,
  validateBody(CreateStudentDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createTeacherStudent(
          user(req),
          req.body as CreateStudentDto,
        ),
      );
  }),
);
workspaceRouter.post(
  '/teacher/students/:childId/resend-invitation',
  signedIn,
  teacherOnly,
  emailSendLimiter,
  asyncHandler(async (req, res) => {
    res.json(
      await service.resendParentInvitation(user(req), param(req, 'childId')),
    );
  }),
);
workspaceRouter.delete(
  '/teacher/students/:childId',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.unlinkTeacherStudent(user(req), param(req, 'childId')),
    );
  }),
);

route('/parent/children', parentOnly, (req) =>
  service.listParentChildren(user(req)),
);
workspaceRouter.post(
  '/parent/children',
  signedIn,
  parentOnly,
  validateBody(CreateChildDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createParentChild(user(req), req.body as CreateChildDto),
      );
  }),
);
workspaceRouter.patch(
  '/parent/children/:childId',
  signedIn,
  parentOnly,
  validateBody(UpdateChildDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateParentChild(
        user(req),
        param(req, 'childId'),
        req.body as UpdateChildDto,
      ),
    );
  }),
);
workspaceRouter.delete(
  '/parent/children/:childId',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.archiveParentChild(user(req), param(req, 'childId')),
    );
  }),
);
route('/parent/children/:childId/teachers', parentOnly, (req) =>
  service.listParentChildTeachers(user(req), param(req, 'childId')),
);
workspaceRouter.post(
  '/parent/children/:childId/teachers',
  signedIn,
  parentOnly,
  validateBody(LinkTeacherDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.linkParentChildTeacher(
          user(req),
          param(req, 'childId'),
          (req.body as LinkTeacherDto).teacherEmail,
        ),
      );
  }),
);
workspaceRouter.delete(
  '/parent/children/:childId/teachers/:teacherId',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.unlinkParentChildTeacher(
        user(req),
        param(req, 'childId'),
        param(req, 'teacherId'),
      ),
    );
  }),
);

route('/teacher/courses', teacherOnly, (req) =>
  service.listTeacherCourses(user(req)),
);
workspaceRouter.post(
  '/teacher/courses',
  signedIn,
  teacherOnly,
  validateBody(CreateCourseDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(await service.createCourse(user(req), req.body as CreateCourseDto));
  }),
);
workspaceRouter.patch(
  '/teacher/courses/:courseId',
  signedIn,
  teacherOnly,
  validateBody(UpdateCourseDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateCourse(
        user(req),
        param(req, 'courseId'),
        req.body as UpdateCourseDto,
      ),
    );
  }),
);
workspaceRouter.delete(
  '/teacher/courses/:courseId',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(await service.archiveCourse(user(req), param(req, 'courseId')));
  }),
);
route('/parent/courses', parentOnly, (req) =>
  service.listParentCourses(
    user(req),
    stringValue(req.query.childId, 'childId'),
  ),
);
route('/teacher/courses/:courseId/curriculum', teacherOnly, (req) =>
  service.getTeacherCourseCurriculum(user(req), param(req, 'courseId')),
);
route('/parent/courses/:courseId/curriculum', parentOnly, (req) =>
  service.getParentCourseCurriculum(
    user(req),
    stringValue(req.query.childId, 'childId'),
    param(req, 'courseId'),
  ),
);
workspaceRouter.post(
  '/teacher/children/:childId/enrollments',
  signedIn,
  teacherOnly,
  validateBody(EnrollChildDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.enrollChild(
          user(req),
          param(req, 'childId'),
          req.body as EnrollChildDto,
        ),
      );
  }),
);

workspaceRouter.post(
  '/teacher/courses/:courseId/modules',
  signedIn,
  teacherOnly,
  validateBody(CreateModuleDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createModule(
          user(req),
          param(req, 'courseId'),
          req.body as CreateModuleDto,
        ),
      );
  }),
);
workspaceRouter.post(
  '/teacher/modules/:moduleId/lessons',
  signedIn,
  teacherOnly,
  validateBody(CreateLessonDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createLesson(
          user(req),
          param(req, 'moduleId'),
          req.body as CreateLessonDto,
        ),
      );
  }),
);
workspaceRouter.patch(
  '/teacher/lessons/:lessonId',
  signedIn,
  teacherOnly,
  validateBody(UpdateLessonDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateLesson(
        user(req),
        param(req, 'lessonId'),
        req.body as UpdateLessonDto,
      ),
    );
  }),
);
workspaceRouter.post(
  '/teacher/lessons/:lessonId/resources',
  signedIn,
  teacherOnly,
  validateBody(CreateResourceDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createResource(
          user(req),
          param(req, 'lessonId'),
          req.body as CreateResourceDto,
        ),
      );
  }),
);
workspaceRouter.post(
  '/teacher/lessons/:lessonId/assets',
  signedIn,
  teacherOnly,
  uploadLimiter,
  lessonAssetUpload,
  validateBody(UploadLessonAssetDto),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new BadRequestException('A file is required');
    res
      .status(201)
      .json(
        await service.uploadLessonAsset(
          user(req),
          param(req, 'lessonId'),
          req.body as UploadLessonAssetDto,
          req.file,
        ),
      );
  }),
);

route('/teacher/availability', teacherOnly, (req) =>
  service.listTeacherAvailability(user(req)),
);
workspaceRouter.post(
  '/teacher/availability',
  signedIn,
  teacherOnly,
  validateBody(CreateAvailabilityDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.addAvailability(
          user(req),
          req.body as CreateAvailabilityDto,
        ),
      );
  }),
);
workspaceRouter.delete(
  '/teacher/availability/:slotId',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(await service.removeAvailability(user(req), param(req, 'slotId')));
  }),
);

workspaceRouter.get(
  '/teacher/classes',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listTeacherClasses(
        user(req),
        {
          from: dateValue(req.query.from, 'from'),
          to: dateValue(req.query.to, 'to'),
        },
        limitValue(req.query.limit),
      ),
    );
  }),
);
workspaceRouter.post(
  '/teacher/classes',
  signedIn,
  teacherOnly,
  validateBody(CreateClassDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createTeacherClass(user(req), req.body as CreateClassDto),
      );
  }),
);
workspaceRouter.patch(
  '/teacher/classes/:classId',
  signedIn,
  teacherOnly,
  validateBody(UpdateClassDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateTeacherClass(
        user(req),
        param(req, 'classId'),
        req.body as UpdateClassDto,
      ),
    );
  }),
);
workspaceRouter.get(
  '/parent/classes',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listParentClasses(
        user(req),
        typeof req.query.childId === 'string' ? req.query.childId : undefined,
        {
          from: dateValue(req.query.from, 'from'),
          to: dateValue(req.query.to, 'to'),
        },
        limitValue(req.query.limit),
      ),
    );
  }),
);
workspaceRouter.get(
  '/parent/booking-slots',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.getBookingSlots(
        user(req),
        stringValue(req.query.childId, 'childId'),
        stringValue(req.query.courseId, 'courseId'),
        typeof req.query.from === 'string' ? req.query.from : undefined,
      ),
    );
  }),
);
workspaceRouter.post(
  '/parent/classes',
  signedIn,
  parentOnly,
  validateBody(BookClassDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(await service.bookParentClass(user(req), req.body as BookClassDto));
  }),
);
workspaceRouter.delete(
  '/parent/classes/:classId',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(await service.cancelParentClass(user(req), param(req, 'classId')));
  }),
);

workspaceRouter.get(
  '/teacher/assignments',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listTeacherAssignments(
        user(req),
        limitValue(req.query.limit),
      ),
    );
  }),
);
workspaceRouter.post(
  '/teacher/assignments',
  signedIn,
  teacherOnly,
  validateBody(CreateAssignmentDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createAssignment(
          user(req),
          req.body as CreateAssignmentDto,
        ),
      );
  }),
);
workspaceRouter.get(
  '/parent/homework',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listParentHomework(
        user(req),
        typeof req.query.childId === 'string' ? req.query.childId : undefined,
        homeworkStatus(req.query.status),
      ),
    );
  }),
);
workspaceRouter.post(
  '/parent/assignments/:assignmentId/submissions',
  signedIn,
  parentOnly,
  validateBody(SubmitAssignmentDto),
  asyncHandler(async (req, res) => {
    const body = req.body as SubmitAssignmentDto;
    res
      .status(201)
      .json(
        await service.submitParentHomework(
          user(req),
          param(req, 'assignmentId'),
          body.childId,
          body.answer,
        ),
      );
  }),
);
workspaceRouter.get(
  '/teacher/review-work',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listTeacherReviewWork(
        user(req),
        limitValue(req.query.limit),
      ),
    );
  }),
);
workspaceRouter.patch(
  '/teacher/submissions/:submissionId',
  signedIn,
  teacherOnly,
  validateBody(EvaluateSubmissionDto),
  asyncHandler(async (req, res) => {
    const body = req.body as EvaluateSubmissionDto;
    res.json(
      await service.evaluateSubmission(
        user(req),
        param(req, 'submissionId'),
        body.score,
        body.feedback,
      ),
    );
  }),
);

/** Homework and assessments prepared for one class (lesson), to assign after a live class. */
workspaceRouter.get(
  '/teacher/lessons/:lessonId/prepared-work',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await listPreparedWork({
        teacherId: user(req).id,
        lessonId: param(req, 'lessonId'),
      }),
    );
  }),
);
workspaceRouter.delete(
  '/teacher/prepared-work/:kind/:id',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    await removePreparedWork(
      user(req).id,
      parseWorkKind(param(req, 'kind')),
      param(req, 'id'),
    );
    res.status(204).end();
  }),
);

workspaceRouter.get(
  '/teacher/quizzes',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listTeacherQuizzes(user(req), limitValue(req.query.limit)),
    );
  }),
);
workspaceRouter.post(
  '/teacher/quizzes',
  signedIn,
  teacherOnly,
  validateBody(CreateQuizDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(await service.createQuiz(user(req), req.body as CreateQuizDto));
  }),
);
workspaceRouter.get(
  '/parent/quizzes',
  signedIn,
  parentOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listParentQuizzes(
        user(req),
        typeof req.query.childId === 'string' ? req.query.childId : undefined,
      ),
    );
  }),
);
workspaceRouter.post(
  '/parent/quizzes/:quizId/attempts',
  signedIn,
  parentOnly,
  validateBody(SubmitQuizDto),
  asyncHandler(async (req, res) => {
    const body = req.body as SubmitQuizDto;
    res
      .status(201)
      .json(
        await service.submitQuizAttempt(
          user(req),
          param(req, 'quizId'),
          body.childId,
          body.answers,
        ),
      );
  }),
);
route('/parent/materials', parentOnly, (req) =>
  service.listParentMaterials(
    user(req),
    typeof req.query.childId === 'string' ? req.query.childId : undefined,
  ),
);
route('/parent/progress', parentOnly, (req) =>
  service.getParentProgress(
    user(req),
    typeof req.query.childId === 'string' ? req.query.childId : undefined,
  ),
);
route('/parent/invoices', parentOnly, (req) =>
  service.listParentInvoices(
    user(req),
    typeof req.query.childId === 'string' ? req.query.childId : undefined,
  ),
);
route('/teacher/invoices', teacherOnly, (req) =>
  service.listTeacherInvoices(user(req), limitValue(req.query.limit)),
);
workspaceRouter.patch(
  '/teacher/invoices/:invoiceId',
  signedIn,
  teacherOnly,
  validateBody(UpdateInvoiceStatusDto),
  asyncHandler(async (req, res) => {
    const status = (req.body as UpdateInvoiceStatusDto).status;
    if (status !== InvoiceStatus.PAID && status !== InvoiceStatus.VOID) {
      throw new BadRequestException('status must be PAID or VOID');
    }
    res.json(
      await service.updateTeacherInvoice(
        user(req),
        param(req, 'invoiceId'),
        status,
      ),
    );
  }),
);
workspaceRouter.get(
  '/teacher/payments',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listTeacherPayments(
        user(req),
        typeof req.query.from === 'string' ? req.query.from : undefined,
        limitValue(req.query.limit),
      ),
    );
  }),
);
workspaceRouter.patch(
  '/teacher/payments/:paymentId',
  signedIn,
  teacherOnly,
  validateBody(MarkPaymentDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateTeacherPayment(
        user(req),
        param(req, 'paymentId'),
        (req.body as MarkPaymentDto).status,
      ),
    );
  }),
);
workspaceRouter.get(
  '/teacher/announcements',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.listTeacherAnnouncements(
        user(req),
        limitValue(req.query.limit),
      ),
    );
  }),
);
workspaceRouter.post(
  '/teacher/announcements',
  signedIn,
  teacherOnly,
  validateBody(CreateAnnouncementDto),
  asyncHandler(async (req, res) => {
    res
      .status(201)
      .json(
        await service.createAnnouncement(
          user(req),
          req.body as CreateAnnouncementDto,
        ),
      );
  }),
);
route('/parent/announcements', parentOnly, (req) =>
  service.listParentAnnouncements(
    user(req),
    typeof req.query.childId === 'string' ? req.query.childId : undefined,
  ),
);

// ---- Teacher content: edit and delete. The service checks ownership.
workspaceRouter.patch(
  '/teacher/modules/:moduleId',
  signedIn,
  teacherOnly,
  validateBody(UpdateModuleDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateModule(
        user(req),
        param(req, 'moduleId'),
        req.body as UpdateModuleDto,
      ),
    );
  }),
);
workspaceRouter.delete(
  '/teacher/modules/:moduleId',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(await service.deleteModule(user(req), param(req, 'moduleId')));
  }),
);
workspaceRouter.patch(
  '/teacher/assignments/:assignmentId',
  signedIn,
  teacherOnly,
  validateBody(UpdateAssignmentDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateAssignment(
        user(req),
        param(req, 'assignmentId'),
        req.body as UpdateAssignmentDto,
      ),
    );
  }),
);
workspaceRouter.delete(
  '/teacher/assignments/:assignmentId',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.deleteAssignment(user(req), param(req, 'assignmentId')),
    );
  }),
);
workspaceRouter.patch(
  '/teacher/quizzes/:quizId',
  signedIn,
  teacherOnly,
  validateBody(UpdateQuizDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateQuiz(
        user(req),
        param(req, 'quizId'),
        req.body as UpdateQuizDto,
      ),
    );
  }),
);
workspaceRouter.delete(
  '/teacher/quizzes/:quizId',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(await service.deleteQuiz(user(req), param(req, 'quizId')));
  }),
);
workspaceRouter.patch(
  '/teacher/announcements/:announcementId',
  signedIn,
  teacherOnly,
  validateBody(UpdateAnnouncementDto),
  asyncHandler(async (req, res) => {
    res.json(
      await service.updateAnnouncement(
        user(req),
        param(req, 'announcementId'),
        req.body as UpdateAnnouncementDto,
      ),
    );
  }),
);
workspaceRouter.delete(
  '/teacher/announcements/:announcementId',
  signedIn,
  teacherOnly,
  asyncHandler(async (req, res) => {
    res.json(
      await service.deleteAnnouncement(user(req), param(req, 'announcementId')),
    );
  }),
);
