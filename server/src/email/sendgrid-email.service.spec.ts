import sgMail from '@sendgrid/mail';
import { SendGridEmailService } from './sendgrid-email.service';

const emailEnvironment = [
  'SENDGRID_API_KEY',
  'SENDGRID_FROM_EMAIL',
  'SENDGRID_FROM_NAME',
  'FRONTEND_URL',
] as const;

describe('SendGridEmailService', () => {
  let sendMock: jest.SpiedFunction<typeof sgMail.send>;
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
      subject: 'Learner has been enrolled: your Codecraft Learning account is ready',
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
});
