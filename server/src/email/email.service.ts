import MailComposer from 'nodemailer/lib/mail-composer';
import { BRAND_NAME, type RenderedEmail } from './templates/layout';
import { childJoinedClassTemplate } from './templates/child-joined-class.template';
import { passwordResetTemplate } from './templates/password-reset.template';
import { studentEnrollmentTemplate } from './templates/student-enrollment.template';
import {
  AuditAction,
  AuditCategory,
  AuditOutcome,
} from '../common/audit/audit-log.schema';
import {
  auditErrorMessage,
  sanitizeForAudit,
} from '../common/audit/audit-redact';
import { recordAuditEntry } from '../common/audit/audit-writer';
import { codecraftMailboxConfig } from './gmail/gmail-config';
import {
  gmailConnections,
  type GmailConnectionService,
} from './gmail/gmail-connection.service';
import { GoogleApiError, sendRawMessage } from './gmail/google-api';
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
  'EMAIL_NOT_CONFIGURED' | 'EMAIL_DELIVERY_FAILED';

export class EmailDeliveryError extends Error {
  constructor(
    message: string,
    public readonly code: EmailDeliveryErrorCode,
    public readonly providerStatusCode?: number,
    public readonly providerMessage?: string,
    /** Google's error, when Gmail refused the request. */
    public readonly providerError?: GoogleApiError,
  ) {
    super(message);
    this.name = 'EmailDeliveryError';
  }
}

/**
 * What the audit log records about one email. Never put the link token, a password or the body
 * here: only who it went to, which template, and non-secret facts about it.
 */
export interface EmailAuditInfo {
  template: string;
  recipientEmail: string;
  recipientName?: string;
  /** e.g. `{ entity: 'User', id }` for the account the email is about. */
  subject?: { entity: string; id?: string };
  metadata?: Record<string, unknown>;
}

/**
 * The teacher an email is from. When they have connected Gmail it is sent from their mailbox;
 * otherwise from the Codecraft account as "<Teacher> via Codecraft Learning", replying to them.
 */
export interface TeacherSender {
  teacherId: string;
  name: string;
  email: string;
}

export interface StudentRegistrationEmail {
  recipientEmail: string;
  recipientName: string;
  teacherName: string;
  learnerName: string;
  temporaryPassword?: string;
}

export interface ChildJoinedClassEmail {
  recipientEmail: string;
  recipientName: string;
  learnerName: string;
  teacherName: string;
  classTitle: string;
  classId: string;
  joinedAtText: string;
}

export interface PasswordResetEmail {
  recipientEmail: string;
  recipientName: string;
  token: string;
  expiresInMinutes: number;
}

/** Errors whose audit entry `deliver` has already written. */
const auditedErrors = new WeakSet<object>();

/** Emails a teacher's parents get: sent from the teacher's Gmail when connected. */
type FromTeacher = { recipientEmail: string; sender?: TeacherSender };
export type ClassReminderEmail = Omit<ClassReminderTemplateData, 'portalUrl'> &
  FromTeacher;
export type InvoiceReminderEmail = Omit<
  InvoiceReminderTemplateData,
  'portalUrl'
> &
  FromTeacher;
export type AssignmentPostedEmail = Omit<
  AssignmentPostedTemplateData,
  'portalUrl'
> &
  FromTeacher;

interface DeliveryConfig {
  frontendUrl: string;
}

function deliveryConfig(): DeliveryConfig {
  const frontendUrl = process.env.FRONTEND_URL;
  if (!frontendUrl || !codecraftMailboxConfig()) {
    throw new EmailDeliveryError(
      'Email delivery is not configured.',
      'EMAIL_NOT_CONFIGURED',
    );
  }
  return { frontendUrl };
}

interface Address {
  name: string;
  address: string;
}

/** Builds an absolute link into the web app, e.g. `/login`. */
function appLink(
  frontendUrl: string,
  path: string,
  params?: Record<string, string>,
): string {
  try {
    const url = new URL(path, frontendUrl);
    for (const [key, value] of Object.entries(params ?? {}))
      url.searchParams.set(key, value);
    return url.toString();
  } catch {
    throw new EmailDeliveryError(
      'The link in this email is not configured.',
      'EMAIL_NOT_CONFIGURED',
    );
  }
}

export class EmailService {
  constructor(
    private readonly connections: Pick<
      GmailConnectionService,
      'teacherMailbox' | 'markNeedsReconnect'
    > = gmailConnections,
  ) {}

  /** Content for each kind of email lives in `./templates`; this class only addresses and delivers them. */
  async sendPasswordResetEmail(details: PasswordResetEmail): Promise<void> {
    const audit: EmailAuditInfo = {
      template: 'password-reset',
      recipientEmail: details.recipientEmail,
      recipientName: details.recipientName,
      metadata: { expiresInMinutes: details.expiresInMinutes },
    };
    await this.audited(audit, async () => {
      const config = deliveryConfig();
      const email = passwordResetTemplate({
        recipientName: details.recipientName,
        resetUrl: appLink(config.frontendUrl, '/reset-password', {
          token: details.token,
        }),
        expiresInMinutes: details.expiresInMinutes,
      });
      await this.deliver(email, audit);
    });
  }

  async sendStudentRegistrationEmail(
    details: StudentRegistrationEmail,
  ): Promise<void> {
    const audit: EmailAuditInfo = {
      template: 'student-enrollment',
      recipientEmail: details.recipientEmail,
      recipientName: details.recipientName,
      metadata: {
        teacherName: details.teacherName,
        learnerName: details.learnerName,
        isNewAccount: Boolean(details.temporaryPassword),
      },
    };
    await this.audited(audit, async () => {
      const config = deliveryConfig();
      const email = studentEnrollmentTemplate({
        recipientName: details.recipientName,
        recipientEmail: details.recipientEmail,
        teacherName: details.teacherName,
        learnerName: details.learnerName,
        temporaryPassword: details.temporaryPassword,
        loginUrl: appLink(config.frontendUrl, '/login'),
      });
      // Carries a one-time password, so it always comes from the Codecraft account.
      await this.deliver(email, audit);
    });
  }

  async sendClassReminderEmail({
    recipientEmail,
    sender,
    ...data
  }: ClassReminderEmail): Promise<void> {
    await this.sendReminderTemplate(
      'class-reminder',
      recipientEmail,
      data.recipientName,
      sender,
      (portalUrl) => classReminderTemplate({ ...data, portalUrl }),
    );
  }

  async sendInvoiceReminderEmail({
    recipientEmail,
    sender,
    ...data
  }: InvoiceReminderEmail): Promise<void> {
    await this.sendReminderTemplate(
      'invoice-reminder',
      recipientEmail,
      data.recipientName,
      sender,
      (portalUrl) => invoiceReminderTemplate({ ...data, portalUrl }),
    );
  }

  async sendAssignmentPostedEmail({
    recipientEmail,
    sender,
    ...data
  }: AssignmentPostedEmail): Promise<void> {
    await this.sendReminderTemplate(
      'assignment-posted',
      recipientEmail,
      data.recipientName,
      sender,
      (portalUrl) => assignmentPostedTemplate({ ...data, portalUrl }),
    );
  }

  /** Sends a parent-portal notice and records it like every other email. */
  private async sendReminderTemplate(
    template: string,
    recipientEmail: string,
    recipientName: string,
    sender: TeacherSender | undefined,
    render: (portalUrl: string) => RenderedEmail,
  ): Promise<void> {
    const audit: EmailAuditInfo = { template, recipientEmail, recipientName };
    await this.audited(audit, async () => {
      const config = deliveryConfig();
      const email = render(appLink(config.frontendUrl, '/parent'));
      await this.deliver(email, audit, sender);
    });
  }

  async sendChildJoinedClassEmail(
    details: ChildJoinedClassEmail & { sender?: TeacherSender },
  ): Promise<void> {
    const audit: EmailAuditInfo = {
      template: 'child-joined-class',
      recipientEmail: details.recipientEmail,
      recipientName: details.recipientName,
      metadata: { classId: details.classId, learnerName: details.learnerName },
    };
    await this.audited(audit, async () => {
      const config = deliveryConfig();
      const email = childJoinedClassTemplate({
        recipientName: details.recipientName,
        learnerName: details.learnerName,
        teacherName: details.teacherName,
        classTitle: details.classTitle,
        joinedAtText: details.joinedAtText,
        watchUrl: appLink(
          config.frontendUrl,
          `/live/${encodeURIComponent(details.classId)}`,
          { watch: '1' },
        ),
      });
      await this.deliver(email, audit, details.sender);
    });
  }

  /**
   * Runs the preparation and delivery of one email, and records a failure that happens before
   * Gmail is reached (missing configuration, a bad link). `sendVia` records its own outcome.
   */
  protected async audited(
    audit: EmailAuditInfo,
    send: () => Promise<void>,
  ): Promise<void> {
    try {
      await send();
    } catch (error) {
      if (!auditedErrors.has(error as object)) {
        await this.recordEmail(audit, { error });
      }
      throw error;
    }
  }

  /**
   * Picks the mailbox and sends. A teacher email goes from the teacher's Gmail when it is connected
   * and working; otherwise (not connected, token revoked, quota hit, Gmail down) it goes from the
   * Codecraft account with Reply-To set to the teacher. Every attempt gets its own audit entry.
   */
  private async deliver(
    message: RenderedEmail,
    audit: EmailAuditInfo,
    sender?: TeacherSender,
  ): Promise<void> {
    const codecraft = codecraftMailboxConfig();
    if (!codecraft) {
      throw new EmailDeliveryError(
        'Email delivery is not configured.',
        'EMAIL_NOT_CONFIGURED',
      );
    }
    let fallbackReason: string | undefined;
    if (sender) {
      const mailbox = await this.connections.teacherMailbox(sender.teacherId);
      if (mailbox.ok) {
        try {
          await this.sendVia(
            'teacher',
            mailbox.refreshToken,
            { name: sender.name, address: mailbox.address },
            undefined,
            message,
            audit,
          );
          return;
        } catch (error) {
          const google =
            error instanceof EmailDeliveryError
              ? error.providerError
              : undefined;
          // A message Gmail rejects outright (bad address) would fail from any mailbox.
          if (!google || google.isMessageRejected) throw error;
          if (google.isAuthFailure) {
            await this.connections.markNeedsReconnect(sender.teacherId, google);
          }
          fallbackReason = google.isAuthFailure
            ? 'TEACHER_GMAIL_AUTH_FAILED'
            : 'TEACHER_GMAIL_SEND_FAILED';
        }
      } else {
        fallbackReason = mailbox.reason;
      }
    }
    await this.sendVia(
      'codecraft',
      codecraft.refreshToken,
      {
        name: sender ? `${sender.name} via ${BRAND_NAME}` : codecraft.fromName,
        address: codecraft.address,
      },
      sender ? { name: sender.name, address: sender.email } : undefined,
      message,
      audit,
      fallbackReason,
    );
  }

  /** Builds the MIME message with Nodemailer, sends it through the Gmail API and audits the attempt. */
  private async sendVia(
    via: 'teacher' | 'codecraft',
    refreshToken: string,
    from: Address,
    replyTo: Address | undefined,
    message: RenderedEmail,
    audit: EmailAuditInfo,
    fallbackReason?: string,
  ): Promise<void> {
    const route = { from: from.address, sentVia: via, fallbackReason };
    let sent: { id: string; threadId: string };
    try {
      const raw = await new MailComposer({
        from,
        to: { name: audit.recipientName ?? '', address: audit.recipientEmail },
        ...(replyTo ? { replyTo } : {}),
        subject: message.subject,
        text: message.text,
        html: message.html,
        // Tells mail servers and vacation responders this is an automatic message.
        headers: { 'Auto-Submitted': 'auto-generated' },
      })
        .compile()
        .build();
      sent = await sendRawMessage(refreshToken, raw);
    } catch (error) {
      const google = error instanceof GoogleApiError ? error : undefined;
      const deliveryError = new EmailDeliveryError(
        'Gmail could not send the email.',
        'EMAIL_DELIVERY_FAILED',
        google?.status || undefined,
        google
          ? `${google.reason ?? 'error'}: ${google.message}`.slice(0, 1_000)
          : auditErrorMessage(error),
        google,
      );
      auditedErrors.add(deliveryError);
      await this.recordEmail(audit, {
        ...route,
        error: deliveryError,
        subjectLine: message.subject,
      });
      throw deliveryError;
    }
    await this.recordEmail(audit, {
      ...route,
      subjectLine: message.subject,
      messageId: sent.id,
      threadId: sent.threadId,
    });
  }

  private async recordEmail(
    info: EmailAuditInfo,
    result: {
      error?: unknown;
      from?: string;
      sentVia?: 'teacher' | 'codecraft';
      fallbackReason?: string;
      subjectLine?: string;
      messageId?: string;
      threadId?: string;
    },
  ): Promise<void> {
    const error = result.error;
    const deliveryError =
      error instanceof EmailDeliveryError ? error : undefined;
    await recordAuditEntry({
      category: AuditCategory.EMAIL,
      action: AuditAction.EMAIL_SEND,
      outcome: error ? AuditOutcome.FAILURE : AuditOutcome.SUCCESS,
      entity: info.subject?.entity ?? 'Email',
      entityId: info.subject?.id ?? result.messageId,
      email: {
        provider: 'gmail',
        template: info.template,
        to: info.recipientEmail,
        ...(info.recipientName ? { toName: info.recipientName } : {}),
        ...(result.from ? { from: result.from } : {}),
        ...(result.sentVia ? { sentVia: result.sentVia } : {}),
        ...(result.fallbackReason
          ? { fallbackReason: result.fallbackReason }
          : {}),
        ...(result.subjectLine ? { subject: result.subjectLine } : {}),
        ...(result.messageId ? { messageId: result.messageId } : {}),
        ...(result.threadId ? { threadId: result.threadId } : {}),
        ...(deliveryError?.providerStatusCode !== undefined
          ? { providerStatusCode: deliveryError.providerStatusCode }
          : {}),
        ...(info.metadata
          ? {
              metadata: sanitizeForAudit(info.metadata) as Record<
                string,
                unknown
              >,
            }
          : {}),
      },
      ...(error
        ? {
            error: {
              code: deliveryError?.code ?? 'EMAIL_PREPARATION_FAILED',
              message:
                deliveryError?.providerMessage ?? auditErrorMessage(error),
              ...(deliveryError?.providerStatusCode !== undefined
                ? { statusCode: deliveryError.providerStatusCode }
                : {}),
            },
          }
        : {}),
    });
  }
}
