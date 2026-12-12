import sgMail from '@sendgrid/mail';
import { BRAND_NAME, type RenderedEmail } from './templates/layout';
import { passwordResetTemplate } from './templates/password-reset.template';
import { studentEnrollmentTemplate } from './templates/student-enrollment.template';
import {
  classReminderTemplate,
  type ClassReminderTemplateData,
} from './templates/class-reminder.template';
import {
  invoiceReminderTemplate,
  type InvoiceReminderTemplateData,
} from './templates/invoice-reminder.template';
import {
  assignmentPostedTemplate,
  type AssignmentPostedTemplateData,
} from './templates/assignment-posted.template';

export type EmailDeliveryErrorCode =
  'SENDGRID_NOT_CONFIGURED' | 'SENDGRID_DELIVERY_FAILED';

export class EmailDeliveryError extends Error {
  constructor(
    message: string,
    public readonly code: EmailDeliveryErrorCode,
  ) {
    super(message);
    this.name = 'EmailDeliveryError';
  }
}

export interface StudentRegistrationEmail {
  recipientEmail: string;
  recipientName: string;
  teacherName: string;
  learnerName: string;
  temporaryPassword?: string;
}

export interface PasswordResetEmail {
  recipientEmail: string;
  recipientName: string;
  token: string;
  expiresInMinutes: number;
}

export type ClassReminderEmail = Omit<ClassReminderTemplateData, 'portalUrl'> & {
  recipientEmail: string;
};
export type InvoiceReminderEmail = Omit<InvoiceReminderTemplateData, 'portalUrl'> & {
  recipientEmail: string;
};
export type AssignmentPostedEmail = Omit<AssignmentPostedTemplateData, 'portalUrl'> & {
  recipientEmail: string;
};

interface DeliveryConfig {
  apiKey: string;
  fromEmail: string;
  frontendUrl: string;
}

function deliveryConfig(): DeliveryConfig {
  const apiKey = process.env.SENDGRID_API_KEY?.trim();
  const fromEmail = process.env.SENDGRID_FROM_EMAIL?.trim();
  const frontendUrl = process.env.FRONTEND_URL;
  if (!apiKey || !fromEmail || !frontendUrl) {
    throw new EmailDeliveryError(
      'Email delivery is not configured.',
      'SENDGRID_NOT_CONFIGURED',
    );
  }
  return { apiKey, fromEmail, frontendUrl };
}

/** Builds an absolute link into the web app, e.g. `/login`. */
function appLink(frontendUrl: string, path: string, params?: Record<string, string>): string {
  try {
    const url = new URL(path, frontendUrl);
    for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
    return url.toString();
  } catch {
    throw new EmailDeliveryError(
      'The link in this email is not configured.',
      'SENDGRID_NOT_CONFIGURED',
    );
  }
}

export class SendGridEmailService {
  /** Content for each kind of email lives in `./templates`; this class only addresses and delivers them. */
  async sendPasswordResetEmail(details: PasswordResetEmail): Promise<void> {
    const config = deliveryConfig();
    const email = passwordResetTemplate({
      recipientName: details.recipientName,
      resetUrl: appLink(config.frontendUrl, '/reset-password', { token: details.token }),
      expiresInMinutes: details.expiresInMinutes,
    });
    await this.deliver(config, details.recipientEmail, details.recipientName, email);
  }

  async sendStudentRegistrationEmail(details: StudentRegistrationEmail): Promise<void> {
    const config = deliveryConfig();
    const email = studentEnrollmentTemplate({
      recipientName: details.recipientName,
      recipientEmail: details.recipientEmail,
      teacherName: details.teacherName,
      learnerName: details.learnerName,
      temporaryPassword: details.temporaryPassword,
      loginUrl: appLink(config.frontendUrl, '/login'),
    });
    await this.deliver(config, details.recipientEmail, details.recipientName, email);
  }

  async sendClassReminderEmail({ recipientEmail, ...data }: ClassReminderEmail): Promise<void> {
    const config = deliveryConfig();
    const email = classReminderTemplate({ ...data, portalUrl: appLink(config.frontendUrl, '/parent') });
    await this.deliver(config, recipientEmail, data.recipientName, email);
  }

  async sendInvoiceReminderEmail({ recipientEmail, ...data }: InvoiceReminderEmail): Promise<void> {
    const config = deliveryConfig();
    const email = invoiceReminderTemplate({ ...data, portalUrl: appLink(config.frontendUrl, '/parent') });
    await this.deliver(config, recipientEmail, data.recipientName, email);
  }

  async sendAssignmentPostedEmail({ recipientEmail, ...data }: AssignmentPostedEmail): Promise<void> {
    const config = deliveryConfig();
    const email = assignmentPostedTemplate({ ...data, portalUrl: appLink(config.frontendUrl, '/parent') });
    await this.deliver(config, recipientEmail, data.recipientName, email);
  }

  private async deliver(
    config: DeliveryConfig,
    toEmail: string,
    toName: string,
    message: RenderedEmail,
  ): Promise<void> {
    try {
      sgMail.setApiKey(config.apiKey);
      await sgMail.send({
        to: { email: toEmail, name: toName },
        from: {
          email: config.fromEmail,
          name: process.env.SENDGRID_FROM_NAME?.trim() || BRAND_NAME,
        },
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch {
      throw new EmailDeliveryError(
        'SendGrid could not deliver the email.',
        'SENDGRID_DELIVERY_FAILED',
      );
    }
  }
}
