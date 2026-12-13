import { newId } from '../common/uuid';
import { Connection } from 'mongoose';
import { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import {
  ChildModel,
  ClassSessionModel,
  CourseEnrollmentModel,
  CourseModuleModel,
  CourseModel,
  LessonModel,
  LessonResourceModel,
  TeacherStudentModel,
  UserModel,
  TeacherModel,
} from '../db/models';
import { S3Storage } from '../storage/s3-storage';
import {
  EmailDeliveryError,
  EmailService,
} from '../email/email.service';
import { UserRole } from '../users/schemas/user.schema';
import { WorkspaceService } from './workspace.service';

function activeLinksQuery(childIds: string[]) {
  const query = {
    select: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(childIds.map((childId) => ({ childId }))),
  };
  query.select.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  return query;
}

function classesQuery() {
  const query = {
    select: jest.fn(),
    sort: jest.fn(),
    limit: jest.fn(),
    populate: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue([]),
  };
  query.select.mockReturnValue(query);
  query.sort.mockReturnValue(query);
  query.limit.mockReturnValue(query);
  query.populate.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  return query;
}

function resultQuery<T>(result: T) {
  const query = {
    select: jest.fn(),
    session: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(result),
  };
  query.select.mockReturnValue(query);
  query.session.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  return query;
}

describe('WorkspaceService teacher visibility', () => {
  const teacherId = newId();
  const childId = newId();
  const teacher: AuthenticatedUser = {
    id: teacherId.toString(),
    email: 'teacher@example.com',
    name: 'Teacher',
    role: UserRole.TEACHER,
    mustChangePassword: false,
  };
  const service = new WorkspaceService({} as Connection);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('WorkspaceService enrollment scheduling', () => {
    const teacherId = newId();
    const childId = newId();
    const courseId = newId();
    const teacher: AuthenticatedUser = {
      id: teacherId.toString(),
      email: 'teacher@example.com',
      name: 'Teacher',
      role: UserRole.TEACHER,
      mustChangePassword: false,
    };
    const service = new WorkspaceService({} as Connection);

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('rejects generated enrollments that clash with an existing class', async () => {
      const firstClassDate = new Date(Date.now() + 3 * 24 * 60 * 60_000);
      firstClassDate.setUTCHours(0, 0, 0, 0);
      const scheduledAt = new Date(firstClassDate);
      scheduledAt.setUTCHours(9);
      const childQuery = resultQuery({ _id: childId });
      const courseQuery = resultQuery({
        _id: courseId,
        title: 'HTML & CSS',
        classCount: 1,
        isActive: true,
      });
      const teacherQuery = resultQuery({
        meetingUrl: 'https://meet.google.com/example',
        timeZone: 'UTC',
      });
      const existingClassesQuery = resultQuery([
        { scheduledAt, durationMinutes: 60 },
      ]);
      jest.spyOn(TeacherStudentModel, 'exists').mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: newId() }),
      } as never);
      jest.spyOn(ChildModel, 'findOne').mockReturnValue(childQuery as never);
      jest.spyOn(CourseModel, 'findOne').mockReturnValue(courseQuery as never);
      jest.spyOn(CourseEnrollmentModel, 'exists').mockResolvedValue(null);
      jest.spyOn(TeacherModel, 'findOne').mockReturnValue(teacherQuery as never);
      jest
        .spyOn(ClassSessionModel, 'find')
        .mockReturnValue(existingClassesQuery as never);
      const modulesQuery = classesQuery();
      jest
        .spyOn(CourseModuleModel, 'find')
        .mockReturnValue(modulesQuery as never);

      await expect(
        service.enrollChild(teacher, childId.toString(), {
          courseId: courseId.toString(),
          feePerClassCents: 2_500,
          weekdays: [firstClassDate.getUTCDay()],
          firstClassDate: firstClassDate.toISOString().slice(0, 10),
          startMinute: 540,
        }),
      ).rejects.toThrow(
        `Schedule conflicts with an existing class at ${scheduledAt.toISOString()}`,
      );
    });
  });

  describe('WorkspaceService student registration email', () => {
    const teacherId = newId();
    const teacher: AuthenticatedUser = {
      id: teacherId.toString(),
      email: 'teacher@example.com',
      name: 'Teacher',
      role: UserRole.TEACHER,
      mustChangePassword: false,
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    function prepareParentRegistration() {
      let transactionCommitted = false;
      const session = {
        withTransaction: jest.fn((work: () => Promise<unknown>) =>
          work().then((result) => {
            transactionCommitted = true;
            return result;
          }),
        ),
        endSession: jest.fn().mockResolvedValue(undefined),
      };
      const connection = {
        startSession: jest.fn().mockResolvedValue(session),
      } as unknown as Connection;
      const parent = {
        _id: newId(),
        name: 'Parent',
        email: 'parent@example.com',
      };
      const child = {
        _id: newId(),
        parentId: parent._id,
        firstName: 'Learner',
        lastName: 'Example',
      };

      jest
        .spyOn(UserModel, 'findOne')
        .mockReturnValue(resultQuery(null) as never);
      jest.spyOn(UserModel, 'create').mockResolvedValue([parent] as never);
      jest.spyOn(ChildModel, 'create').mockResolvedValue([child] as never);
      jest
        .spyOn(TeacherStudentModel, 'create')
        .mockResolvedValue([{ _id: newId() }] as never);
      const sendEmail = jest
        .spyOn(EmailService.prototype, 'sendStudentRegistrationEmail')
        .mockImplementation(() =>
          transactionCommitted
            ? Promise.resolve()
            : Promise.reject(
                new Error('Email must be sent after registration commits'),
              ),
        );

      return {
        service: new WorkspaceService(connection),
        sendEmail,
      };
    }

    it('emails the parent login after the student registration commits', async () => {
      const { service, sendEmail } = prepareParentRegistration();

      const result = await service.createTeacherStudent(teacher, {
        parentEmail: 'parent@example.com',
        parentName: 'Parent',
        childFirstName: 'Learner',
        childLastName: 'Example',
      });

      const sentDetails = sendEmail.mock.calls[0]?.[0];
      expect(sentDetails?.recipientEmail).toBe('parent@example.com');
      expect(sentDetails?.learnerName).toBe('Learner Example');
      expect(typeof sentDetails?.temporaryPassword).toBe('string');
      expect(result.emailSent).toBe(true);
      expect(typeof result.temporaryPassword).toBe('string');
    });

    it('preserves the registration and one-time credential when email delivery fails', async () => {
      const { service, sendEmail } = prepareParentRegistration();
      sendEmail.mockRejectedValue(
        new EmailDeliveryError(
          'Gmail could not send the email.',
          'EMAIL_DELIVERY_FAILED',
        ),
      );

      const result = await service.createTeacherStudent(teacher, {
        parentEmail: 'parent@example.com',
        parentName: 'Parent',
        childFirstName: 'Learner',
        childLastName: 'Example',
      });

      expect(result.emailSent).toBe(false);
      expect(result.emailMessage).toContain('Share the one-time password');
      expect(typeof result.temporaryPassword).toBe('string');
    });

    it('reissues a one-time password only while the parent is still onboarding', async () => {
      let transactionCommitted = false;
      const session = {
        withTransaction: jest.fn((work: () => Promise<unknown>) =>
          work().then((result) => {
            transactionCommitted = true;
            return result;
          }),
        ),
        endSession: jest.fn().mockResolvedValue(undefined),
      };
      const childId = newId();
      const parent = {
        _id: newId(),
        name: 'Parent',
        email: 'parent@example.com',
        role: UserRole.PARENT,
        isActive: true,
        mustChangePassword: true,
        mustChangePasswordUntil: new Date(Date.now() + 60_000),
        passwordHash: 'old-password-hash',
        save: jest.fn().mockResolvedValue(undefined),
      };
      const child = {
        _id: childId,
        parentId: parent._id,
        firstName: 'Learner',
        lastName: 'Example',
      };
      const connection = {
        startSession: jest.fn().mockResolvedValue(session),
      } as unknown as Connection;
      jest.spyOn(TeacherStudentModel, 'exists').mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: newId() }),
      } as never);
      jest
        .spyOn(ChildModel, 'findOne')
        .mockReturnValue(resultQuery(child) as never);
      jest
        .spyOn(UserModel, 'findOne')
        .mockReturnValue(resultQuery(parent) as never);
      const sendEmail = jest
        .spyOn(EmailService.prototype, 'sendStudentRegistrationEmail')
        .mockImplementation(() =>
          transactionCommitted
            ? Promise.resolve()
            : Promise.reject(
                new Error('Email must be sent after registration commits'),
              ),
        );

      const result = await new WorkspaceService(
        connection,
      ).resendParentInvitation(teacher, childId.toString());

      expect(parent.save).toHaveBeenCalledTimes(1);
      expect(parent.passwordHash).not.toBe('old-password-hash');
      expect(parent.mustChangePasswordUntil.getTime()).toBeGreaterThan(
        Date.now(),
      );
      expect(typeof sendEmail.mock.calls[0]?.[0].temporaryPassword).toBe(
        'string',
      );
      expect(result.emailSent).toBe(true);
      expect(result.parent.email).toBe('parent@example.com');
    });

    it('does not reset an established parent password when resending an invitation', async () => {
      const childId = newId();
      const parent = {
        _id: newId(),
        name: 'Parent',
        email: 'parent@example.com',
        role: UserRole.PARENT,
        isActive: true,
        mustChangePassword: false,
        passwordHash: 'existing-password-hash',
        save: jest.fn().mockResolvedValue(undefined),
      };
      const child = {
        _id: childId,
        parentId: parent._id,
        firstName: 'Learner',
        lastName: 'Example',
      };
      const session = {
        withTransaction: jest.fn((work: () => Promise<unknown>) => work()),
        endSession: jest.fn().mockResolvedValue(undefined),
      };
      const connection = {
        startSession: jest.fn().mockResolvedValue(session),
      } as unknown as Connection;
      jest.spyOn(TeacherStudentModel, 'exists').mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: newId() }),
      } as never);
      jest
        .spyOn(ChildModel, 'findOne')
        .mockReturnValue(resultQuery(child) as never);
      jest
        .spyOn(UserModel, 'findOne')
        .mockReturnValue(resultQuery(parent) as never);
      const sendEmail = jest.spyOn(
        EmailService.prototype,
        'sendStudentRegistrationEmail',
      );

      await expect(
        new WorkspaceService(connection).resendParentInvitation(
          teacher,
          childId.toString(),
        ),
      ).rejects.toThrow('The parent has already set a password');

      expect(parent.save).not.toHaveBeenCalled();
      expect(parent.passwordHash).toBe('existing-password-hash');
      expect(sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('WorkspaceService S3 asset URLs', () => {
    const teacherId = newId();
    const lessonId = newId();
    const moduleId = newId();
    const teacher: AuthenticatedUser = {
      id: teacherId.toString(),
      email: 'teacher@example.com',
      name: 'Teacher',
      role: UserRole.TEACHER,
      mustChangePassword: false,
    };
    const service = new WorkspaceService({} as Connection);
    const storageUrl =
      'https://bucket.s3.us-east-1.amazonaws.com/assets/file.pdf';
    const downloadUrl = 'https://signed.example.test/file';

    afterEach(() => {
      jest.restoreAllMocks();
    });

    function mockOwnedLesson() {
      jest
        .spyOn(LessonModel, 'findById')
        .mockReturnValue(resultQuery({ _id: lessonId, moduleId }) as never);
      jest.spyOn(CourseModuleModel, 'findById').mockReturnValue(
        resultQuery({
          _id: moduleId,
          courseId: newId(),
        }) as never,
      );
      jest
        .spyOn(CourseModel, 'findOne')
        .mockReturnValue(resultQuery({ _id: newId() }) as never);
    }

    it('stores the stable URL for uploaded slide resources', async () => {
      mockOwnedLesson();
      jest.spyOn(S3Storage.prototype, 'putObject').mockResolvedValue();
      jest
        .spyOn(S3Storage.prototype, 'createObjectUrl')
        .mockReturnValue(storageUrl);
      jest
        .spyOn(S3Storage.prototype, 'createDownloadUrl')
        .mockResolvedValue(downloadUrl);
      const resource = {
        _id: newId(),
        lessonId,
        title: 'Lesson slides',
        type: 'PDF',
        url: storageUrl,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const createResource = jest
        .spyOn(LessonResourceModel, 'create')
        .mockResolvedValue(resource as never);

      await service.uploadLessonAsset(
        teacher,
        lessonId.toString(),
        { kind: 'slides', title: 'Lesson slides' },
        {
          buffer: Buffer.from('%PDF-1.7'),
          originalname: 'lesson.pdf',
          mimetype: 'application/pdf',
          size: 8,
        },
      );

      expect(createResource).toHaveBeenCalledWith(
        expect.objectContaining({ url: storageUrl }),
      );
    });

    it('stores the stable URL for expected-result images', async () => {
      mockOwnedLesson();
      jest.spyOn(S3Storage.prototype, 'putObject').mockResolvedValue();
      jest
        .spyOn(S3Storage.prototype, 'createObjectUrl')
        .mockReturnValue(storageUrl);
      jest
        .spyOn(S3Storage.prototype, 'createDownloadUrl')
        .mockResolvedValue(downloadUrl);
      const updatedLesson = {
        _id: lessonId,
        moduleId,
        expectedImageUrl: storageUrl,
        expectedImageKey: 'asset-key',
      };
      const updateLesson = jest
        .spyOn(LessonModel, 'findOneAndUpdate')
        .mockReturnValue(resultQuery(updatedLesson) as never);

      await service.uploadLessonAsset(
        teacher,
        lessonId.toString(),
        { kind: 'expected-image' },
        {
          buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          originalname: 'expected.png',
          mimetype: 'image/png',
          size: 8,
        },
      );

      const update: unknown = updateLesson.mock.calls[0]?.[1];
      expect(update).toMatchObject({
        $set: { expectedImageUrl: storageUrl },
      });
    });
  });

  it('limits class lists to children with an active teacher link', async () => {
    const links = activeLinksQuery([childId]);
    const classes = classesQuery();
    const linkFind = jest
      .spyOn(TeacherStudentModel, 'find')
      .mockReturnValue(links as never);
    const classFind = jest
      .spyOn(ClassSessionModel, 'find')
      .mockReturnValue(classes as never);

    await service.listTeacherClasses(teacher, {});

    expect(linkFind).toHaveBeenCalledWith({
      teacherId,
      isActive: true,
    });
    expect(classFind).toHaveBeenCalledWith({
      teacherId,
      childId: { $in: [childId] },
    });
  });

  it('does not query class records when the teacher has no active students', async () => {
    const links = activeLinksQuery([]);
    jest.spyOn(TeacherStudentModel, 'find').mockReturnValue(links as never);
    const classFind = jest.spyOn(ClassSessionModel, 'find');

    await expect(service.listTeacherClasses(teacher, {})).resolves.toEqual([]);
    expect(classFind).not.toHaveBeenCalled();
  });
});
