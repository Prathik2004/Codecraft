import { EmailService, type TeacherSender } from './email.service';
import * as auditWriter from '../common/audit/audit-writer';
import * as googleApi from './gmail/google-api';
import { GoogleApiError } from './gmail/google-api';

const emailEnvironment = [
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REDIRECT_URI',
  'CODECRAFT_GMAIL_ADDRESS',
  'CODECRAFT_GMAIL_REFRESH_TOKEN',
  'CODECRAFT_GMAIL_FROM_NAME',
  'FRONTEND_URL',
] as const;

const teacher: TeacherSender = {
  teacherId: 'teacher-1',
  name: 'Mr Rao',
  email: 'rao@gmail.com',
};

const classReminder = {
  sender: teacher,
  recipientEmail: 'parent@example.com',
  recipientName: 'Parent',
  learnerName: 'Kabir',
  teacherName: 'Mr Rao',
  classTitle: 'Loops',
  scheduledAt: new Date('2026-12-14T11:00:00Z'),
  durationMinutes: 60,
  timeZone: 'Asia/Kolkata',
};

/** The MIME message handed to Gmail for call `index`, decoded headers and all. */
function sentMessage(
  sendMock: jest.SpiedFunction<typeof googleApi.sendRawMessage>,
  index = 0,
) {
  const [token, raw] = sendMock.mock.calls[index] ?? [];
  return { token, mime: raw?.toString('utf8') ?? '' };
}

describe('EmailService', () => {
  let sendMock: jest.SpiedFunction<typeof googleApi.sendRawMessage>;
  let auditMock: jest.SpiedFunction<typeof auditWriter.recordAuditEntry>;
  let connections: {
    teacherMailbox: jest.Mock;
    markNeedsReconnect: jest.Mock;
  };
  let service: EmailService;
  const originalEnvironment = new Map(
    emailEnvironment.map((name) => [name, process.env[name]]),
  );

  beforeEach(() => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'client-id';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret';
    process.env.GOOGLE_OAUTH_REDIRECT_URI =
      'https://api.example/api/v1/gmail/oauth/callback';
    process.env.CODECRAFT_GMAIL_ADDRESS = 'hello@codecraft.example';
    process.env.CODECRAFT_GMAIL_REFRESH_TOKEN = 'codecraft-refresh';
    process.env.CODECRAFT_GMAIL_FROM_NAME = 'Codecraft Learning';
    process.env.FRONTEND_URL = 'https://codecraft.example';
    sendMock = jest
      .spyOn(googleApi, 'sendRawMessage')
      .mockResolvedValue({ id: 'gmail-msg-1', threadId: 'thread-1' });
    auditMock = jest
      .spyOn(auditWriter, 'recordAuditEntry')
      .mockResolvedValue(undefined);
    connections = {
      teacherMailbox: jest
        .fn()
        .mockResolvedValue({
          ok: false,
          reason: 'TEACHER_GMAIL_NOT_CONNECTED',
        }),
      markNeedsReconnect: jest.fn().mockResolvedValue(undefined),
    };
    service = new EmailService(connections);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    for (const name of emailEnvironment) {
      const value = originalEnvironment.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  describe('system emails', () => {
    it('sends the enrollment email from the Codecraft account with the one-time password', async () => {
      // Built at runtime so secret scanners don't flag a test fixture.
      const oneTimeCode = ['fixture', 'otp', '42'].join('-');
      await service.sendStudentRegistrationEmail({
        recipientEmail: 'parent@example.com',
        recipientName: 'Parent',
        teacherName: 'Teacher',
        learnerName: 'Learner',
        temporaryPassword: oneTimeCode,
      });

      const { token, mime } = sentMessage(sendMock);
      expect(token).toBe('codecraft-refresh');
      expect(mime).toContain(
        'From: Codecraft Learning <hello@codecraft.example>',
      );
      expect(mime).toContain('To: Parent <parent@example.com>');
      expect(mime).toContain('Auto-Submitted: auto-generated');
      expect(mime).not.toMatch(/^Reply-To:/m);
      expect(mime).toContain(oneTimeCode);
      expect(mime).toContain('multipart/alternative');
      // The enrollment email never consults the teacher's mailbox.
      expect(connections.teacherMailbox).not.toHaveBeenCalled();
    });

    it('reports missing Gmail configuration without attempting delivery', async () => {
      delete process.env.CODECRAFT_GMAIL_REFRESH_TOKEN;

      await expect(
        service.sendStudentRegistrationEmail({
          recipientEmail: 'parent@example.com',
          recipientName: 'Parent',
          teacherName: 'Teacher',
          learnerName: 'Learner',
        }),
      ).rejects.toMatchObject({ code: 'EMAIL_NOT_CONFIGURED' });
      expect(sendMock).not.toHaveBeenCalled();
      expect(auditMock).toHaveBeenCalledTimes(1);
      expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
        outcome: 'FAILURE',
        email: { template: 'student-enrollment', to: 'parent@example.com' },
        error: { code: 'EMAIL_NOT_CONFIGURED' },
      });
    });

    it('writes an audit entry with the Gmail message and thread ids and no secrets', async () => {
      await service.sendPasswordResetEmail({
        recipientEmail: 'parent@example.com',
        recipientName: 'Parent',
        token: 'reset-token-value',
        expiresInMinutes: 30,
      });

      expect(auditMock).toHaveBeenCalledTimes(1);
      const entry = auditMock.mock.calls[0]?.[0];
      expect(entry).toMatchObject({
        category: 'EMAIL',
        action: 'EMAIL_SEND',
        outcome: 'SUCCESS',
        entityId: 'gmail-msg-1',
        email: {
          provider: 'gmail',
          template: 'password-reset',
          to: 'parent@example.com',
          toName: 'Parent',
          from: 'hello@codecraft.example',
          sentVia: 'codecraft',
          messageId: 'gmail-msg-1',
          threadId: 'thread-1',
          metadata: { expiresInMinutes: 30 },
        },
      });
      expect(JSON.stringify(entry)).not.toContain('reset-token-value');
      expect(JSON.stringify(entry)).not.toContain('codecraft-refresh');
    });

    it('audits enrollment emails without the one-time password', async () => {
      const oneTimeCode = ['fixture', 'one', 'time', 'code'].join('-');
      await service.sendStudentRegistrationEmail({
        recipientEmail: 'parent@example.com',
        recipientName: 'Parent',
        teacherName: 'Teacher',
        learnerName: 'Learner',
        temporaryPassword: oneTimeCode,
      });
      const entry = auditMock.mock.calls[0]?.[0];
      expect(entry).toMatchObject({
        outcome: 'SUCCESS',
        email: {
          template: 'student-enrollment',
          metadata: { learnerName: 'Learner', isNewAccount: true },
        },
      });
      expect(JSON.stringify(entry)).not.toContain(oneTimeCode);
    });

    it('audits a Gmail rejection once, with its status and reason', async () => {
      sendMock.mockRejectedValue(
        new GoogleApiError(
          'Invalid To header',
          400,
          'invalidArgument',
          'gmail',
        ),
      );

      await expect(
        service.sendStudentRegistrationEmail({
          recipientEmail: 'bad@example.com',
          recipientName: 'Parent',
          teacherName: 'Teacher',
          learnerName: 'Learner',
        }),
      ).rejects.toMatchObject({
        name: 'EmailDeliveryError',
        code: 'EMAIL_DELIVERY_FAILED',
        message: 'Gmail could not send the email.',
      });

      expect(auditMock).toHaveBeenCalledTimes(1);
      expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
        outcome: 'FAILURE',
        email: { to: 'bad@example.com', providerStatusCode: 400 },
        error: {
          code: 'EMAIL_DELIVERY_FAILED',
          statusCode: 400,
          message: 'invalidArgument: Invalid To header',
        },
      });
    });
  });

  describe('teacher emails', () => {
    it("sends from the teacher's own Gmail when it is connected", async () => {
      connections.teacherMailbox.mockResolvedValue({
        ok: true,
        address: 'rao@gmail.com',
        refreshToken: 'teacher-refresh',
      });

      await service.sendClassReminderEmail(classReminder);

      expect(sendMock).toHaveBeenCalledTimes(1);
      const { token, mime } = sentMessage(sendMock);
      expect(token).toBe('teacher-refresh');
      expect(mime).toContain('From: Mr Rao <rao@gmail.com>');
      expect(mime).not.toMatch(/^Reply-To:/m);
      expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
        outcome: 'SUCCESS',
        email: {
          template: 'class-reminder',
          from: 'rao@gmail.com',
          sentVia: 'teacher',
          messageId: 'gmail-msg-1',
        },
      });
      expect(auditMock.mock.calls[0]?.[0].email).not.toHaveProperty(
        'fallbackReason',
      );
    });

    it('falls back to the Codecraft account, replying to the teacher, when Gmail is not connected', async () => {
      await service.sendInvoiceReminderEmail({
        sender: teacher,
        recipientEmail: 'parent@example.com',
        recipientName: 'Parent',
        learnerName: 'Kabir',
        teacherName: 'Mr Rao',
        invoiceNumber: 'INV-1',
        description: 'December classes',
        amountCents: 5000,
        currency: 'INR',
        issuedAt: new Date('2026-12-01T00:00:00Z'),
        dueAt: new Date('2026-12-15T00:00:00Z'),
        timeZone: 'Asia/Kolkata',
        stage: 'DUE_SOON',
      });

      const { token, mime } = sentMessage(sendMock);
      expect(token).toBe('codecraft-refresh');
      expect(mime).toContain(
        'From: Mr Rao via Codecraft Learning <hello@codecraft.example>',
      );
      expect(mime).toContain('Reply-To: Mr Rao <rao@gmail.com>');
      expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
        outcome: 'SUCCESS',
        email: {
          template: 'invoice-reminder',
          sentVia: 'codecraft',
          fallbackReason: 'TEACHER_GMAIL_NOT_CONNECTED',
        },
      });
    });

    it('marks the mailbox for reconnection and falls back when Google refuses the token', async () => {
      connections.teacherMailbox.mockResolvedValue({
        ok: true,
        address: 'rao@gmail.com',
        refreshToken: 'teacher-refresh',
      });
      const revoked = new GoogleApiError(
        'Token has been expired or revoked.',
        400,
        'invalid_grant',
        'oauth',
      );
      sendMock
        .mockRejectedValueOnce(revoked)
        .mockResolvedValueOnce({ id: 'gmail-msg-2', threadId: 'thread-2' });

      await service.sendClassReminderEmail(classReminder);

      expect(connections.markNeedsReconnect).toHaveBeenCalledWith(
        'teacher-1',
        revoked,
      );
      expect(sendMock.mock.calls.map(([token]) => token)).toEqual([
        'teacher-refresh',
        'codecraft-refresh',
      ]);
      // One entry for the failed teacher attempt and one for the fallback.
      expect(auditMock).toHaveBeenCalledTimes(2);
      expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
        outcome: 'FAILURE',
        email: { sentVia: 'teacher', from: 'rao@gmail.com' },
        error: { code: 'EMAIL_DELIVERY_FAILED' },
      });
      expect(auditMock.mock.calls[1]?.[0]).toMatchObject({
        outcome: 'SUCCESS',
        email: {
          sentVia: 'codecraft',
          fallbackReason: 'TEACHER_GMAIL_AUTH_FAILED',
          messageId: 'gmail-msg-2',
        },
      });
    });

    it('falls back without asking for a reconnect when the teacher hits a Gmail sending limit', async () => {
      connections.teacherMailbox.mockResolvedValue({
        ok: true,
        address: 'rao@gmail.com',
        refreshToken: 'teacher-refresh',
      });
      sendMock.mockRejectedValueOnce(
        new GoogleApiError('Rate limit', 429, 'rateLimitExceeded', 'gmail'),
      );

      await service.sendClassReminderEmail(classReminder);

      expect(connections.markNeedsReconnect).not.toHaveBeenCalled();
      expect(auditMock.mock.calls[1]?.[0]).toMatchObject({
        outcome: 'SUCCESS',
        email: { fallbackReason: 'TEACHER_GMAIL_SEND_FAILED' },
      });
    });

    it('does not retry from the Codecraft account when Gmail rejects the message itself', async () => {
      connections.teacherMailbox.mockResolvedValue({
        ok: true,
        address: 'rao@gmail.com',
        refreshToken: 'teacher-refresh',
      });
      sendMock.mockRejectedValueOnce(
        new GoogleApiError(
          'Invalid To header',
          400,
          'invalidArgument',
          'gmail',
        ),
      );

      await expect(
        service.sendClassReminderEmail(classReminder),
      ).rejects.toMatchObject({ code: 'EMAIL_DELIVERY_FAILED' });
      expect(sendMock).toHaveBeenCalledTimes(1);
      expect(auditMock).toHaveBeenCalledTimes(1);
    });

    it('notes a reconnect-needed mailbox as the fallback reason', async () => {
      connections.teacherMailbox.mockResolvedValue({
        ok: false,
        reason: 'TEACHER_GMAIL_NEEDS_RECONNECT',
      });
      await service.sendClassReminderEmail(classReminder);
      expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
        email: { fallbackReason: 'TEACHER_GMAIL_NEEDS_RECONNECT' },
      });
    });
  });
});
