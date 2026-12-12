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
  type TeacherSender,
} from '../email/email.service';
import type { InvoiceReminderStage } from '../email/templates/invoice-reminder.template';
import { ClassSessionStatus } from '../workspace/schemas/class-session.schema';
import { InvoiceStatus } from '../workspace/schemas/invoice.schema';
import { ReminderKind, ReminderLogStatus } from './reminder-log.schema';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface ReminderSettings {
  /** Remind parents this long before a class starts. */
  classLeadMs: number;
  /** Send the "due soon" reminder this long before an invoice's due date. */
  invoiceDueSoonMs: number;
  /** After the due date, remind again every this often... */
  invoiceOverdueEveryMs: number;
  /** ...up to this many overdue reminders in total. */
  invoiceOverdueMaxReminders: number;
  /** Invoices issued without a due date get "still unpaid" reminders starting this long after issue. */
  invoiceUndatedGraceMs: number;
  /** A failed send is retried after this long, up to `maxAttempts` tries. */
  retryAfterMs: number;
  maxAttempts: number;
  /** Most records looked at per kind on one run, so a backlog can't stall the server. */
  batchSize: number;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  classLeadMs: 24 * HOUR,
  invoiceDueSoonMs: 3 * DAY,
  invoiceOverdueEveryMs: 7 * DAY,
  invoiceOverdueMaxReminders: 3,
  invoiceUndatedGraceMs: 7 * DAY,
  retryAfterMs: HOUR,
  maxAttempts: 3,
  batchSize: 500,
};

export interface ReminderRunSummary {
  classReminders: number;
  invoiceReminders: number;
  failed: number;
}

interface ParentInfo {
  _id: string;
  name: string;
  email: string;
  timeZone: string;
}

interface ChildInfo {
  _id: string;
  parentId: string;
  firstName: string;
  lastName: string;
}

interface TeacherInfo {
  _id: string;
  name: string;
  email: string;
  meetingUrl?: string;
}

/** Parent emails go from the teacher's own Gmail when they have connected it. */
function senderOf(teacher: TeacherInfo): TeacherSender {
  return { teacherId: teacher._id, name: teacher.name, email: teacher.email };
}

interface ClaimTarget {
  key: string;
  kind: ReminderKind;
  recipientId: string;
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function learnerName(child: ChildInfo): string {
  return `${child.firstName} ${child.lastName}`.trim();
}

/**
 * Finds what parents should be reminded about and emails them through {@link EmailService}
 * (from the teacher's Gmail when connected, otherwise from the Codecraft account).
 * Every email is claimed in the `reminderlogs` collection first, so each reminder is sent at most once.
 */
export class ReminderService {
  private readonly settings: ReminderSettings;

  constructor(
    private readonly email = new EmailService(),
    settings: Partial<ReminderSettings> = {},
  ) {
    this.settings = { ...DEFAULT_REMINDER_SETTINGS, ...settings };
  }

  async runDueReminders(now = new Date()): Promise<ReminderRunSummary> {
    const classes = await this.sendClassReminders(now);
    const invoices = await this.sendInvoiceReminders(now);
    return {
      classReminders: classes.sent,
      invoiceReminders: invoices.sent,
      failed: classes.failed + invoices.failed,
    };
  }

  /** Emails each parent once about every scheduled class starting within `classLeadMs`. */
  async sendClassReminders(now = new Date()) {
    const classes = await ClassSessionModel.find({
      status: ClassSessionStatus.SCHEDULED,
      scheduledAt: {
        $gt: now,
        $lte: new Date(now.getTime() + this.settings.classLeadMs),
      },
    })
      .select(
        '_id teacherId childId courseId title number scheduledAt durationMinutes meetingUrl',
      )
      .sort({ scheduledAt: 1 })
      .limit(this.settings.batchSize)
      .lean()
      .exec();
    if (classes.length === 0) return { sent: 0, failed: 0 };

    const lookup = await this.loadPeople(classes);
    const courseTitles = await this.courseTitles(
      classes.map((entry) => entry.courseId),
    );
    let sent = 0;
    let failed = 0;
    for (const entry of classes) {
      const people = lookup(entry.teacherId, entry.childId);
      if (!people) continue;
      const { child, parent, teacher } = people;
      const target: ClaimTarget = {
        key: `${ReminderKind.CLASS_UPCOMING}:${entry._id}:${entry.scheduledAt.toISOString()}:${parent._id}`,
        kind: ReminderKind.CLASS_UPCOMING,
        recipientId: parent._id,
      };
      const outcome = await this.sendOnce(target, now, () =>
        this.email.sendClassReminderEmail({
          sender: senderOf(teacher),
          recipientEmail: parent.email,
          recipientName: parent.name,
          learnerName: learnerName(child),
          teacherName: teacher.name,
          classTitle:
            entry.title ||
            courseTitles.get(entry.courseId) ||
            (entry.number ? `Class ${entry.number}` : 'Class'),
          scheduledAt: entry.scheduledAt,
          durationMinutes: entry.durationMinutes,
          timeZone: parent.timeZone,
          meetingUrl: entry.meetingUrl || teacher.meetingUrl || undefined,
        }),
      );
      if (outcome === 'sent') sent += 1;
      if (outcome === 'failed') failed += 1;
    }
    return { sent, failed };
  }

  /**
   * Emails parents about pending invoices: once a few days before the due date, then every
   * `invoiceOverdueEveryMs` after it (capped). Invoices without a due date are chased the same way,
   * starting `invoiceUndatedGraceMs` after they were issued.
   */
  async sendInvoiceReminders(now = new Date()) {
    const s = this.settings;
    const overdueWindowMs =
      s.invoiceOverdueEveryMs * s.invoiceOverdueMaxReminders;
    const invoices = await InvoiceModel.find({
      status: InvoiceStatus.PENDING,
      amountCents: { $gt: 0 },
      $or: [
        {
          dueAt: {
            $gt: new Date(now.getTime() - overdueWindowMs),
            $lte: new Date(now.getTime() + s.invoiceDueSoonMs),
          },
        },
        {
          dueAt: { $exists: false },
          createdAt: {
            $gt: new Date(
              now.getTime() - s.invoiceUndatedGraceMs - overdueWindowMs,
            ),
            $lte: new Date(now.getTime() - s.invoiceUndatedGraceMs),
          },
        },
      ],
    })
      .select(
        '_id teacherId parentId childId number description amountCents currency dueAt createdAt',
      )
      .sort({ createdAt: 1 })
      .limit(s.batchSize)
      .lean()
      .exec();
    if (invoices.length === 0) return { sent: 0, failed: 0 };

    const lookup = await this.loadPeople(invoices);
    let sent = 0;
    let failed = 0;
    for (const invoice of invoices) {
      const people = lookup(invoice.teacherId, invoice.childId);
      // Invoices are addressed to the parent recorded on the invoice; skip if the child moved.
      if (!people || people.parent._id !== invoice.parentId) continue;
      const step = this.invoiceStep(invoice, now);
      if (!step) continue;
      const { child, parent, teacher } = people;
      const target: ClaimTarget = {
        key: `${step.kind}:${invoice._id}:${step.anchor.toISOString()}:${step.round}`,
        kind: step.kind,
        recipientId: parent._id,
      };
      const outcome = await this.sendOnce(target, now, () =>
        this.email.sendInvoiceReminderEmail({
          sender: senderOf(teacher),
          recipientEmail: parent.email,
          recipientName: parent.name,
          learnerName: learnerName(child),
          teacherName: teacher.name,
          invoiceNumber: invoice.number,
          description: invoice.description,
          amountCents: invoice.amountCents,
          currency: invoice.currency,
          dueAt: invoice.dueAt,
          issuedAt: invoice.createdAt,
          timeZone: parent.timeZone,
          stage: step.stage,
        }),
      );
      if (outcome === 'sent') sent += 1;
      if (outcome === 'failed') failed += 1;
    }
    return { sent, failed };
  }

  /** Which reminder (if any) an invoice is due for right now. `round` makes repeat reminders unique. */
  invoiceStep(
    invoice: { dueAt?: Date; createdAt: Date },
    now: Date,
  ): {
    kind: ReminderKind;
    stage: InvoiceReminderStage;
    anchor: Date;
    round: number;
  } | null {
    const s = this.settings;
    const anchor =
      invoice.dueAt ??
      new Date(invoice.createdAt.getTime() + s.invoiceUndatedGraceMs);
    const elapsed = now.getTime() - anchor.getTime();
    if (elapsed < 0) {
      if (!invoice.dueAt || -elapsed > s.invoiceDueSoonMs) return null;
      return {
        kind: ReminderKind.INVOICE_DUE_SOON,
        stage: 'DUE_SOON',
        anchor,
        round: 0,
      };
    }
    const round = Math.floor(elapsed / s.invoiceOverdueEveryMs);
    if (round >= s.invoiceOverdueMaxReminders) return null;
    return {
      kind: ReminderKind.INVOICE_OVERDUE,
      stage: invoice.dueAt ? 'OVERDUE' : 'UNPAID',
      anchor,
      round,
    };
  }

  /**
   * Tells parents that new homework was posted. One email per parent, naming each of their learners
   * who got it. Safe to call more than once for the same assignment.
   */
  async notifyAssignmentPosted(
    assignmentId: string,
    now = new Date(),
  ): Promise<number> {
    const assignment = await AssignmentModel.findById(assignmentId)
      .select(
        '_id teacherId courseId targetChildIds isTargeted title dueAt isActive',
      )
      .lean()
      .exec();
    if (!assignment || !assignment.isActive) return 0;

    const enrolled = await CourseEnrollmentModel.find({
      teacherId: assignment.teacherId,
      courseId: assignment.courseId,
      isActive: true,
      ...(assignment.isTargeted
        ? { childId: { $in: assignment.targetChildIds } }
        : {}),
    })
      .select('childId')
      .lean()
      .exec();
    const pairs = [...new Set(enrolled.map((entry) => entry.childId))].map(
      (childId) => ({
        teacherId: assignment.teacherId,
        childId,
      }),
    );
    if (pairs.length === 0) return 0;

    const lookup = await this.loadPeople(pairs);
    const courseTitle =
      (await this.courseTitles([assignment.courseId])).get(
        assignment.courseId,
      ) ?? 'your course';
    const byParent = new Map<
      string,
      { parent: ParentInfo; teacher: TeacherInfo; learners: string[] }
    >();
    for (const pair of pairs) {
      const people = lookup(pair.teacherId, pair.childId);
      if (!people) continue;
      const group = byParent.get(people.parent._id) ?? {
        parent: people.parent,
        teacher: people.teacher,
        learners: [],
      };
      group.learners.push(learnerName(people.child));
      byParent.set(people.parent._id, group);
    }

    let sent = 0;
    for (const { parent, teacher, learners } of byParent.values()) {
      const outcome = await this.sendOnce(
        {
          key: `${ReminderKind.ASSIGNMENT_POSTED}:${assignment._id}:${parent._id}`,
          kind: ReminderKind.ASSIGNMENT_POSTED,
          recipientId: parent._id,
        },
        now,
        () =>
          this.email.sendAssignmentPostedEmail({
            sender: senderOf(teacher),
            recipientEmail: parent.email,
            recipientName: parent.name,
            learnerNames: learners.sort(),
            teacherName: teacher.name,
            courseTitle,
            assignmentTitle: assignment.title,
            dueAt: assignment.dueAt,
            timeZone: parent.timeZone,
          }),
      );
      if (outcome === 'sent') sent += 1;
    }
    return sent;
  }

  /**
   * Loads the child, parent and teacher for each (teacher, child) pair and returns a lookup that
   * yields them only while the teacher still teaches the child, the child isn't archived and both
   * accounts are active.
   */
  private async loadPeople(
    pairs: Array<{ teacherId: string; childId: string }>,
  ) {
    const childIds = [...new Set(pairs.map((pair) => pair.childId))];
    const teacherIds = [...new Set(pairs.map((pair) => pair.teacherId))];
    const [children, teachers, links] = await Promise.all([
      ChildModel.find({ _id: { $in: childIds }, isArchived: false })
        .select('_id parentId firstName lastName')
        .lean()
        .exec(),
      TeacherModel.find({ _id: { $in: teacherIds }, isActive: true })
        .select('_id name email meetingUrl')
        .lean()
        .exec(),
      TeacherStudentModel.find({
        teacherId: { $in: teacherIds },
        childId: { $in: childIds },
        isActive: true,
      })
        .select('teacherId childId')
        .lean()
        .exec(),
    ]);
    const parentIds = [...new Set(children.map((child) => child.parentId))];
    const parents = await UserModel.find({
      _id: { $in: parentIds },
      isActive: true,
    })
      .select('_id name email timeZone')
      .lean()
      .exec();

    const childById = new Map(
      children.map((child) => [child._id, child as ChildInfo]),
    );
    const teacherById = new Map(
      teachers.map((teacher) => [teacher._id, teacher as TeacherInfo]),
    );
    const parentById = new Map(
      parents.map((parent) => [parent._id, parent as ParentInfo]),
    );
    const linked = new Set(
      links.map((link) => `${link.teacherId}:${link.childId}`),
    );

    return (teacherId: string, childId: string) => {
      if (!linked.has(`${teacherId}:${childId}`)) return null;
      const child = childById.get(childId);
      const teacher = teacherById.get(teacherId);
      const parent = child ? parentById.get(child.parentId) : undefined;
      if (!child || !teacher || !parent?.email) return null;
      return { child, teacher, parent };
    };
  }

  private async courseTitles(
    courseIds: string[],
  ): Promise<Map<string, string>> {
    const courses = await CourseModel.find({
      _id: { $in: [...new Set(courseIds)] },
    })
      .select('_id title')
      .lean()
      .exec();
    return new Map(courses.map((course) => [course._id, course.title]));
  }

  /**
   * Claims `target.key`, sends, and records the result. Returns 'skipped' when another run already
   * sent (or is sending) this reminder, or a failed send isn't due for a retry yet.
   */
  private async sendOnce(
    target: ClaimTarget,
    now: Date,
    send: () => Promise<void>,
  ): Promise<'sent' | 'failed' | 'skipped'> {
    if (!(await this.claim(target, now))) return 'skipped';
    try {
      await send();
    } catch (error: unknown) {
      if (!(error instanceof EmailDeliveryError)) {
        console.error('Reminder email crashed', { kind: target.kind, error });
      } else {
        console.error('Reminder email failed', {
          kind: target.kind,
          code: error.code,
        });
      }
      await ReminderLogModel.updateOne(
        { key: target.key },
        {
          $set: {
            status: ReminderLogStatus.FAILED,
            retryAfter: new Date(now.getTime() + this.settings.retryAfterMs),
          },
        },
      ).exec();
      return 'failed';
    }
    await ReminderLogModel.updateOne(
      { key: target.key },
      {
        $set: { status: ReminderLogStatus.SENT, sentAt: new Date() },
        $unset: { retryAfter: 1 },
      },
    ).exec();
    return 'sent';
  }

  private async claim(target: ClaimTarget, now: Date): Promise<boolean> {
    try {
      await ReminderLogModel.create({
        ...target,
        status: ReminderLogStatus.SENDING,
        attempts: 1,
      });
      return true;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    const retried = await ReminderLogModel.findOneAndUpdate(
      {
        key: target.key,
        status: ReminderLogStatus.FAILED,
        attempts: { $lt: this.settings.maxAttempts },
        retryAfter: { $lte: now },
      },
      { $set: { status: ReminderLogStatus.SENDING }, $inc: { attempts: 1 } },
    )
      .lean()
      .exec();
    return retried !== null;
  }
}
