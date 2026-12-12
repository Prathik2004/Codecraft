import { Model, model, models, Schema } from 'mongoose';
import { AuditLog, AuditLogSchema } from '../common/audit/audit-log.schema';
import { auditPlugin } from '../common/audit/audit-plugin';
import { Child, ChildSchema } from '../children/schemas/child.schema';
import {
  CourseEnrollment,
  CourseEnrollmentSchema,
} from '../courses/schemas/course-enrollment.schema';
import { Course, CourseSchema } from '../courses/schemas/course.schema';
import { Enquiry, EnquirySchema } from '../enquiries/schemas/enquiry.schema';
import {
  CourseModule,
  CourseModuleSchema,
} from '../curriculum/schemas/module.schema';
import {
  LessonResource,
  LessonResourceSchema,
} from '../curriculum/schemas/lesson-resource.schema';
import { Lesson, LessonSchema } from '../curriculum/schemas/lesson.schema';
import {
  Announcement,
  AnnouncementSchema,
} from '../workspace/schemas/announcement.schema';
import {
  AssignmentSubmission,
  AssignmentSubmissionSchema,
} from '../workspace/schemas/assignment-submission.schema';
import {
  Assignment,
  AssignmentSchema,
} from '../workspace/schemas/assignment.schema';
import {
  AvailabilitySlot,
  AvailabilitySlotSchema,
} from '../workspace/schemas/availability-slot.schema';
import {
  ClassPayment,
  ClassPaymentSchema,
} from '../workspace/schemas/class-payment.schema';
import {
  ClassSession,
  ClassSessionSchema,
} from '../workspace/schemas/class-session.schema';
import { Invoice, InvoiceSchema } from '../workspace/schemas/invoice.schema';
import {
  QuizAttempt,
  QuizAttemptSchema,
} from '../workspace/schemas/quiz-attempt.schema';
import { Quiz, QuizSchema } from '../workspace/schemas/quiz.schema';
import {
  TeacherStudent,
  TeacherStudentSchema,
} from '../workspace/schemas/teacher-student.schema';
import {
  LiveChatMessage,
  LiveChatMessageSchema,
} from '../live/schemas/live-chat-message.schema';
import {
  LiveClassRecord,
  LiveClassRecordSchema,
} from '../live/schemas/live-class-record.schema';
import {
  LiveTranscriptLine,
  LiveTranscriptLineSchema,
} from '../live/schemas/live-transcript-line.schema';
import {
  LiveWhiteboardSnapshot,
  LiveWhiteboardSnapshotSchema,
} from '../live/schemas/live-whiteboard-snapshot.schema';
import {
  LiveSessionEvent,
  LiveSessionEventSchema,
} from '../live/schemas/live-session-event.schema';
import { useUuidIds } from '../common/uuid';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Teacher, TeacherSchema } from '../teachers/schemas/teacher.schema';
import {
  ReminderLog,
  ReminderLogSchema,
} from '../reminders/reminder-log.schema';
import {
  GmailMailbox,
  GmailMailboxSchema,
} from '../email/gmail/gmail-mailbox.schema';

// GmailMailbox moves its push cursor on every notification; connect and disconnect are audited
// explicitly instead (see gmail-connection.service.ts).
const UNAUDITED_MODELS = new Set(['AuditLog', 'GmailMailbox']);

/**
 * Compiles a model. Every model except the audit log itself gets the audit plugin here, so each
 * create, update and delete is recorded without each schema having to opt in.
 */
function getModel<T>(name: string, schema: Schema): Model<T> {
  const existing = models[name];
  if (existing) return existing as Model<T>;
  if (!UNAUDITED_MODELS.has(name)) {
    schema.plugin(auditPlugin, { deduplicate: true });
  }
  return model(name, useUuidIds(schema)) as Model<T>;
}

export const UserModel = getModel<User>('User', UserSchema);
export const TeacherModel = getModel<Teacher>('Teacher', TeacherSchema);
export const ChildModel = getModel<Child>('Child', ChildSchema);
export const CourseModel = getModel<Course>('Course', CourseSchema);
export const CourseEnrollmentModel = getModel<CourseEnrollment>(
  'CourseEnrollment',
  CourseEnrollmentSchema,
);
export const CourseModuleModel = getModel<CourseModule>(
  'CourseModule',
  CourseModuleSchema,
);
export const LessonModel = getModel<Lesson>('Lesson', LessonSchema);
export const LessonResourceModel = getModel<LessonResource>(
  'LessonResource',
  LessonResourceSchema,
);
export const TeacherStudentModel = getModel<TeacherStudent>(
  'TeacherStudent',
  TeacherStudentSchema,
);
export const ClassSessionModel = getModel<ClassSession>(
  'ClassSession',
  ClassSessionSchema,
);
export const AvailabilitySlotModel = getModel<AvailabilitySlot>(
  'AvailabilitySlot',
  AvailabilitySlotSchema,
);
export const AssignmentModel = getModel<Assignment>(
  'Assignment',
  AssignmentSchema,
);
export const AssignmentSubmissionModel = getModel<AssignmentSubmission>(
  'AssignmentSubmission',
  AssignmentSubmissionSchema,
);
export const QuizModel = getModel<Quiz>('Quiz', QuizSchema);
export const QuizAttemptModel = getModel<QuizAttempt>(
  'QuizAttempt',
  QuizAttemptSchema,
);
export const InvoiceModel = getModel<Invoice>('Invoice', InvoiceSchema);
export const ClassPaymentModel = getModel<ClassPayment>(
  'ClassPayment',
  ClassPaymentSchema,
);
export const AnnouncementModel = getModel<Announcement>(
  'Announcement',
  AnnouncementSchema,
);
export const AuditLogModel = getModel<AuditLog>('AuditLog', AuditLogSchema);
export const EnquiryModel = getModel<Enquiry>('Enquiry', EnquirySchema);
export const ReminderLogModel = getModel<ReminderLog>(
  'ReminderLog',
  ReminderLogSchema,
);
export const LiveSessionEventModel = getModel<LiveSessionEvent>(
  'LiveSessionEvent',
  LiveSessionEventSchema,
);
export const LiveChatMessageModel = getModel<LiveChatMessage>(
  'LiveChatMessage',
  LiveChatMessageSchema,
);
export const LiveClassRecordModel = getModel<LiveClassRecord>(
  'LiveClassRecord',
  LiveClassRecordSchema,
);
export const LiveTranscriptLineModel = getModel<LiveTranscriptLine>(
  'LiveTranscriptLine',
  LiveTranscriptLineSchema,
);
export const LiveWhiteboardSnapshotModel = getModel<LiveWhiteboardSnapshot>(
  'LiveWhiteboardSnapshot',
  LiveWhiteboardSnapshotSchema,
);
export const GmailMailboxModel = getModel<GmailMailbox>(
  'GmailMailbox',
  GmailMailboxSchema,
);
