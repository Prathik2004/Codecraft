/* eslint-disable @typescript-eslint/no-unsafe-assignment -- jest asymmetric matchers are typed any */
import {
  AssignmentModel,
  ChildModel,
  ClassSessionModel,
  CourseEnrollmentModel,
  CourseModel,
  InvoiceModel,
  ReminderLogModel,
  TeacherModel,
  TeacherStudentModel,
  UserModel,
} from '../db/models';
import {
  EmailDeliveryError,
  EmailService,
} from '../email/email.service';
import { ReminderKind, ReminderLogStatus } from './reminder-log.schema';
import { ReminderService } from './reminder.service';

/** A chainable stand-in for a mongoose query that resolves to `result`. */
function query<T>(result: T) {
  const chain: Record<string, jest.Mock> = {};
  for (const method of ['select', 'sort', 'limit', 'lean', 'session']) {
    chain[method] = jest.fn(() => chain);
  }
  chain.exec = jest.fn().mockResolvedValue(result);
  return chain as never;
}

const now = new Date('2026-12-12T10:00:00Z');
const teacher = {
  _id: 'teacher-1',
  name: 'Mr. Rao',
  email: 'rao@example.com',
  meetingUrl: 'https://meet.google.com/aaa-bbbb-ccc',
};
const child = {
  _id: 'child-1',
  parentId: 'parent-1',
  firstName: 'Kabir',
  lastName: 'Sen',
};
const parent = {
  _id: 'parent-1',
  name: 'Asha',
  email: 'asha@example.com',
  timeZone: 'Asia/Kolkata',
};

function mockPeople() {
  jest.spyOn(ChildModel, 'find').mockReturnValue(query([child]));
  jest.spyOn(TeacherModel, 'find').mockReturnValue(query([teacher]));
  jest
    .spyOn(TeacherStudentModel, 'find')
    .mockReturnValue(query([{ teacherId: teacher._id, childId: child._id }]));
  jest.spyOn(UserModel, 'find').mockReturnValue(query([parent]));
  jest
    .spyOn(CourseModel, 'find')
    .mockReturnValue(query([{ _id: 'course-1', title: 'Python' }]));
}

describe('ReminderService', () => {
  let email: jest.Mocked<
    Pick<
      EmailService,
      | 'sendClassReminderEmail'
      | 'sendInvoiceReminderEmail'
      | 'sendAssignmentPostedEmail'
    >
  >;
  let claimed: Set<string>;
  let service: ReminderService;
  let logUpdates: jest.SpyInstance;

  beforeEach(() => {
    email = {
      sendClassReminderEmail: jest.fn().mockResolvedValue(undefined),
      sendInvoiceReminderEmail: jest.fn().mockResolvedValue(undefined),
      sendAssignmentPostedEmail: jest.fn().mockResolvedValue(undefined),
    };
    service = new ReminderService(email as unknown as EmailService);
    claimed = new Set();
    // Behave like the unique index on `key`.
    jest.spyOn(ReminderLogModel, 'create').mockImplementation(((doc: {
      key: string;
    }) => {
      if (claimed.has(doc.key)) {
        return Promise.reject(Object.assign(new Error('dup'), { code: 11000 }));
      }
      claimed.add(doc.key);
      return Promise.resolve(doc);
    }) as never);
    jest
      .spyOn(ReminderLogModel, 'findOneAndUpdate')
      .mockReturnValue(query(null));
    logUpdates = jest
      .spyOn(ReminderLogModel, 'updateOne')
      .mockReturnValue(query({}));
    mockPeople();
  });

  afterEach(() => jest.restoreAllMocks());

  describe('class reminders', () => {
    const upcoming = {
      _id: 'class-1',
      teacherId: teacher._id,
      childId: child._id,
      courseId: 'course-1',
      title: 'Loops',
      scheduledAt: new Date('2026-12-12T10:40:00Z'),
      durationMinutes: 60,
    };

    it('emails the parent once, even when the job runs twice', async () => {
      jest.spyOn(ClassSessionModel, 'find').mockReturnValue(query([upcoming]));

      expect(await service.sendClassReminders(now)).toEqual({
        sent: 1,
        failed: 0,
      });
      expect(await service.sendClassReminders(now)).toEqual({
        sent: 0,
        failed: 0,
      });

      expect(email.sendClassReminderEmail).toHaveBeenCalledTimes(1);
      expect(email.sendClassReminderEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientEmail: 'asha@example.com',
          learnerName: 'Kabir Sen',
          classTitle: 'Loops',
          timeZone: 'Asia/Kolkata',
          meetingUrl: teacher.meetingUrl,
          // Sent from the teacher's Gmail when they have connected it.
          sender: {
            teacherId: 'teacher-1',
            name: 'Mr. Rao',
            email: 'rao@example.com',
          },
        }),
      );
      expect(logUpdates).toHaveBeenCalledWith(
        { key: expect.stringContaining('CLASS_UPCOMING:class-1:') },
        expect.objectContaining({
          $set: expect.objectContaining({ status: ReminderLogStatus.SENT }),
        }),
      );
    });

    it('only looks at scheduled classes starting within the next hour', async () => {
      const find = jest
        .spyOn(ClassSessionModel, 'find')
        .mockReturnValue(query([]));
      await service.sendClassReminders(now);
      expect(find).toHaveBeenCalledWith({
        status: 'SCHEDULED',
        scheduledAt: { $gt: now, $lte: new Date('2026-12-12T11:00:00Z') },
      });
    });

    it('reminds again when a class is moved to a new time', async () => {
      const find = jest
        .spyOn(ClassSessionModel, 'find')
        .mockReturnValue(query([upcoming]));
      await service.sendClassReminders(now);
      find.mockReturnValue(
        query([{ ...upcoming, scheduledAt: new Date('2026-12-12T10:50:00Z') }]),
      );
      await service.sendClassReminders(now);
      expect(email.sendClassReminderEmail).toHaveBeenCalledTimes(2);
    });

    it('skips learners the teacher no longer teaches', async () => {
      jest.spyOn(ClassSessionModel, 'find').mockReturnValue(query([upcoming]));
      jest.spyOn(TeacherStudentModel, 'find').mockReturnValue(query([]));
      expect(await service.sendClassReminders(now)).toEqual({
        sent: 0,
        failed: 0,
      });
      expect(email.sendClassReminderEmail).not.toHaveBeenCalled();
    });

    it('marks a failed send for a later retry instead of throwing', async () => {
      jest.spyOn(ClassSessionModel, 'find').mockReturnValue(query([upcoming]));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      email.sendClassReminderEmail.mockRejectedValue(
        new EmailDeliveryError('nope', 'EMAIL_DELIVERY_FAILED'),
      );
      expect(await service.sendClassReminders(now)).toEqual({
        sent: 0,
        failed: 1,
      });
      expect(logUpdates).toHaveBeenCalledWith(
        { key: expect.any(String) },
        {
          $set: {
            status: ReminderLogStatus.FAILED,
            retryAfter: new Date('2026-12-12T11:00:00Z'),
          },
        },
      );
    });
  });

  describe('invoice reminders', () => {
    const invoice = {
      _id: 'invoice-1',
      teacherId: teacher._id,
      parentId: parent._id,
      childId: child._id,
      number: 'INV-1',
      description: 'Python · 8 classes',
      amountCents: 150000,
      currency: 'INR',
      createdAt: new Date('2026-12-01T00:00:00Z'),
    };

    it('sends a due-soon reminder within 3 days of the due date', async () => {
      jest
        .spyOn(InvoiceModel, 'find')
        .mockReturnValue(
          query([{ ...invoice, dueAt: new Date('2026-12-14T00:00:00Z') }]),
        );
      expect(await service.sendInvoiceReminders(now)).toEqual({
        sent: 1,
        failed: 0,
      });
      expect(email.sendInvoiceReminderEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: 'DUE_SOON',
          invoiceNumber: 'INV-1',
          sender: expect.objectContaining({ teacherId: 'teacher-1' }),
        }),
      );
    });

    it('skips an invoice whose parent no longer owns the child', async () => {
      jest.spyOn(InvoiceModel, 'find').mockReturnValue(
        query([
          {
            ...invoice,
            parentId: 'someone-else',
            dueAt: new Date('2026-12-14T00:00:00Z'),
          },
        ]),
      );
      expect(await service.sendInvoiceReminders(now)).toEqual({
        sent: 0,
        failed: 0,
      });
    });

    it('works out the right step for an invoice', () => {
      const day = 24 * 60 * 60 * 1000;
      const at = (offsetDays: number) =>
        new Date(now.getTime() + offsetDays * day);
      const step = (dueAt: Date | undefined, createdAt = invoice.createdAt) =>
        service.invoiceStep({ dueAt, createdAt }, now);

      expect(step(at(5))).toBeNull();
      expect(step(at(2))).toMatchObject({
        kind: ReminderKind.INVOICE_DUE_SOON,
        round: 0,
      });
      expect(step(at(-1))).toMatchObject({
        kind: ReminderKind.INVOICE_OVERDUE,
        stage: 'OVERDUE',
        round: 0,
      });
      expect(step(at(-8))).toMatchObject({ round: 1 });
      expect(step(at(-15))).toMatchObject({ round: 2 });
      expect(step(at(-22))).toBeNull();
      // No due date: chased as "unpaid" a week after it was issued.
      expect(step(undefined, at(-3))).toBeNull();
      expect(step(undefined, at(-8))).toMatchObject({
        stage: 'UNPAID',
        round: 0,
      });
    });
  });

  describe('new homework notices', () => {
    it('sends one email per parent naming all of their learners', async () => {
      const sibling = {
        _id: 'child-2',
        parentId: parent._id,
        firstName: 'Meera',
        lastName: 'Sen',
      };
      jest.spyOn(AssignmentModel, 'findById').mockReturnValue(
        query({
          _id: 'assignment-1',
          teacherId: teacher._id,
          courseId: 'course-1',
          targetChildIds: [],
          isTargeted: false,
          title: 'Write a loop',
          isActive: true,
        }),
      );
      jest
        .spyOn(CourseEnrollmentModel, 'find')
        .mockReturnValue(
          query([{ childId: child._id }, { childId: sibling._id }]),
        );
      jest.spyOn(ChildModel, 'find').mockReturnValue(query([child, sibling]));
      jest.spyOn(TeacherStudentModel, 'find').mockReturnValue(
        query([
          { teacherId: teacher._id, childId: child._id },
          { teacherId: teacher._id, childId: sibling._id },
        ]),
      );

      expect(await service.notifyAssignmentPosted('assignment-1', now)).toBe(1);
      expect(email.sendAssignmentPostedEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          learnerNames: ['Kabir Sen', 'Meera Sen'],
          courseTitle: 'Python',
          assignmentTitle: 'Write a loop',
          teacherName: 'Mr. Rao',
          sender: expect.objectContaining({ email: 'rao@example.com' }),
        }),
      );
      // Calling again (for example on a retry) does not email twice.
      expect(await service.notifyAssignmentPosted('assignment-1', now)).toBe(0);
    });

    it('only emails targeted learners', async () => {
      jest.spyOn(AssignmentModel, 'findById').mockReturnValue(
        query({
          _id: 'assignment-2',
          teacherId: teacher._id,
          courseId: 'course-1',
          targetChildIds: [child._id],
          isTargeted: true,
          title: 'Extra practice',
          isActive: true,
        }),
      );
      const enrollments = jest
        .spyOn(CourseEnrollmentModel, 'find')
        .mockReturnValue(query([{ childId: child._id }]));
      await service.notifyAssignmentPosted('assignment-2', now);
      expect(enrollments).toHaveBeenCalledWith(
        expect.objectContaining({ childId: { $in: [child._id] } }),
      );
    });
  });
});
