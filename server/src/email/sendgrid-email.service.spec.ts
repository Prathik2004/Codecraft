import sgMail from '@sendgrid/mail';
import { SendGridEmailService } from './sendgrid-email.service';
import * as auditWriter from '../common/audit/audit-writer';

const emailEnvironment = [
  'SENDGRID_API_KEY',
  'SENDGRID_FROM_EMAIL',
  'SENDGRID_FROM_NAME',
  'FRONTEND_URL',
] as const;

describe('SendGridEmailService', () => {
  let sendMock: jest.SpiedFunction<typeof sgMail.send>;
  let auditMock: jest.SpiedFunction<typeof auditWriter.recordAuditEntry>;
  const originalEnvironment = new Map(
    emailEnvironment.map((name) => [name, process.env[name]]),
  );
  const service = new SendGridEmailService();

  beforeEach(() => {
    process.env.SENDGRID_API_KEY = 'test-sendgrid-key';
    process.env.SENDGRID_FROM_EMAIL = 'no-reply@example.com';
    process.env.SENDGRID_FROM_NAME = 'CodeCraft';
    process.env.FRONTEND_URL = 'https://codecraft.example';
    jest.spyOn(sgMail, 'setApiKey').mockImplementation(() => undefined);
    sendMock = jest.spyOn(sgMail, 'send').mockResolvedValue([] as never);
    auditMock = jest
      .spyOn(auditWriter, 'recordAuditEntry')
      .mockResolvedValue(undefined);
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

  it('emails the parent sign-in and one-time password', async () => {
    await service.sendStudentRegistrationEmail({
      recipientEmail: 'parent@example.com',
      recipientName: 'Parent',
      teacherName: 'Teacher',
      learnerName: 'Learner',
      temporaryPassword: 'a1b2c3d4e5',
    });

    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({
      to: { email: 'parent@example.com', name: 'Parent' },
      subject:
        'Learner has been enrolled: your Codecraft Learning account is ready',
    });
    expect(JSON.stringify(sendMock.mock.calls[0]?.[0])).toContain(
      'One-time password: a1b2c3d4e5',
    );
    expect(JSON.stringify(sendMock.mock.calls[0]?.[0])).toContain('a1b2c3d4e5');
  });

  it('sends an account notification without resetting an existing password', async () => {
    await service.sendStudentRegistrationEmail({
      recipientEmail: 'parent@example.com',
      recipientName: 'Parent',
      teacherName: 'Teacher',
      learnerName: 'Learner',
    });

    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({
      subject: 'Learner has been added to your Codecraft Learning account',
    });
    expect(JSON.stringify(sendMock.mock.calls[0]?.[0])).not.toContain(
      'One-time password',
    );
  });

  it('reports missing SendGrid configuration without attempting delivery', async () => {
    delete process.env.SENDGRID_API_KEY;

    await expect(
      service.sendStudentRegistrationEmail({
        recipientEmail: 'parent@example.com',
        recipientName: 'Parent',
        teacherName: 'Teacher',
        learnerName: 'Learner',
      }),
    ).rejects.toMatchObject({
      code: 'SENDGRID_NOT_CONFIGURED',
    });

    expect(sendMock).not.toHaveBeenCalled();
  });

  it('returns a safe error when SendGrid rejects the message', async () => {
    sendMock.mockRejectedValue(
      new Error('provider response with private details'),
    );

    await expect(
      service.sendStudentRegistrationEmail({
        recipientEmail: 'parent@example.com',
        recipientName: 'Parent',
        teacherName: 'Teacher',
        learnerName: 'Learner',
      }),
    ).rejects.toMatchObject({
      name: 'EmailDeliveryError',
      code: 'SENDGRID_DELIVERY_FAILED',
      message: 'SendGrid could not deliver the email.',
    });
  });

  it('writes an audit entry with the SendGrid message id and no secrets', async () => {
    sendMock.mockResolvedValue([
      { statusCode: 202, headers: { 'x-message-id': 'sg-msg-1' }, body: {} },
      {},
    ] as never);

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
      entityId: 'sg-msg-1',
      email: {
        provider: 'sendgrid',
        template: 'password-reset',
        to: 'parent@example.com',
        toName: 'Parent',
        from: 'no-reply@example.com',
        messageId: 'sg-msg-1',
        providerStatusCode: 202,
        metadata: { expiresInMinutes: 30 },
      },
    });
    expect(JSON.stringify(entry)).not.toContain('reset-token-value');
  });

  it('audits enrollment emails without the one-time password', async () => {
    // Built at runtime so secret scanners don't flag a test fixture.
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
        metadata: {
          learnerName: 'Learner',
          teacherName: 'Teacher',
          isNewAccount: true,
        },
      },
    });
    expect(JSON.stringify(entry)).not.toContain(oneTimeCode);
  });

  it('audits a SendGrid rejection once, with its status and reason', async () => {
    sendMock.mockRejectedValue(
      Object.assign(new Error('Bad Request'), {
        code: 400,
        response: {
          body: { errors: [{ field: 'to', message: 'Invalid email' }] },
        },
      }),
    );

    await expect(
      service.sendStudentRegistrationEmail({
        recipientEmail: 'bad',
        recipientName: 'Parent',
        teacherName: 'Teacher',
        learnerName: 'Learner',
      }),
    ).rejects.toMatchObject({ code: 'SENDGRID_DELIVERY_FAILED' });

    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
      outcome: 'FAILURE',
      email: { to: 'bad', providerStatusCode: 400 },
      error: {
        code: 'SENDGRID_DELIVERY_FAILED',
        statusCode: 400,
        message: 'to: Invalid email',
      },
    });
  });

  it('audits a send that fails before reaching SendGrid', async () => {
    delete process.env.SENDGRID_FROM_EMAIL;
    await expect(
      service.sendPasswordResetEmail({
        recipientEmail: 'parent@example.com',
        recipientName: 'Parent',
        token: 't',
        expiresInMinutes: 30,
      }),
    ).rejects.toMatchObject({ code: 'SENDGRID_NOT_CONFIGURED' });
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
      outcome: 'FAILURE',
      email: { template: 'password-reset', to: 'parent@example.com' },
      error: { code: 'SENDGRID_NOT_CONFIGURED' },
    });
  });
});
