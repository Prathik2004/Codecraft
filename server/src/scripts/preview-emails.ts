import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { passwordResetTemplate } from '../email/templates/password-reset.template';
import { studentEnrollmentTemplate } from '../email/templates/student-enrollment.template';
import { classReminderTemplate } from '../email/templates/class-reminder.template';
import { invoiceReminderTemplate } from '../email/templates/invoice-reminder.template';
import { assignmentPostedTemplate } from '../email/templates/assignment-posted.template';

/** Writes each email template to HTML files so they can be opened in a browser. Usage: ts-node src/scripts/preview-emails.ts <output-dir> */
const out = process.argv[2] ?? 'email-previews';
mkdirSync(out, { recursive: true });
const base = { recipientName: 'Asha', recipientEmail: 'asha@example.com', teacherName: 'Mr. Rao', learnerName: 'Kabir', loginUrl: 'https://example.com/login' };
writeFileSync(join(out, 'password-reset.html'), passwordResetTemplate({ recipientName: 'Asha', resetUrl: 'https://example.com/reset-password?token=demo', expiresInMinutes: 15 }).html);
writeFileSync(join(out, 'enrollment-new-account.html'), studentEnrollmentTemplate({ ...base, temporaryPassword: 'a1b2c3d4e5' }).html);
writeFileSync(join(out, 'enrollment-existing-account.html'), studentEnrollmentTemplate(base).html);
const portalUrl = 'https://example.com/parent';
const soon = new Date(Date.now() + 20 * 60 * 60 * 1000);
writeFileSync(join(out, 'class-reminder.html'), classReminderTemplate({ recipientName: 'Asha', learnerName: 'Kabir', teacherName: 'Mr. Rao', classTitle: 'Loops and lists', scheduledAt: soon, durationMinutes: 60, timeZone: 'Asia/Kolkata', meetingUrl: 'https://meet.google.com/abc-defg-hij', portalUrl }).html);
const invoice = { recipientName: 'Asha', learnerName: 'Kabir', teacherName: 'Mr. Rao', invoiceNumber: 'INV-1001', description: 'Python basics · 8 classes', amountCents: 400000, currency: 'INR', issuedAt: new Date(), timeZone: 'Asia/Kolkata', portalUrl };
writeFileSync(join(out, 'invoice-due-soon.html'), invoiceReminderTemplate({ ...invoice, dueAt: soon, stage: 'DUE_SOON' }).html);
writeFileSync(join(out, 'invoice-overdue.html'), invoiceReminderTemplate({ ...invoice, dueAt: new Date(Date.now() - 3 * 86_400_000), stage: 'OVERDUE' }).html);
writeFileSync(join(out, 'assignment-posted.html'), assignmentPostedTemplate({ recipientName: 'Asha', learnerNames: ['Kabir'], teacherName: 'Mr. Rao', courseTitle: 'Python basics', assignmentTitle: 'Write a number-guessing game', dueAt: soon, timeZone: 'Asia/Kolkata', portalUrl }).html);
console.log(`Wrote previews to ${out}`);
