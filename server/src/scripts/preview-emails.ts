import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { passwordResetTemplate } from '../email/templates/password-reset.template';
import { studentEnrollmentTemplate } from '../email/templates/student-enrollment.template';

/** Writes each email template to HTML files so they can be opened in a browser. Usage: ts-node src/scripts/preview-emails.ts <output-dir> */
const out = process.argv[2] ?? 'email-previews';
mkdirSync(out, { recursive: true });
const base = { recipientName: 'Asha', recipientEmail: 'asha@example.com', teacherName: 'Mr. Rao', learnerName: 'Kabir', loginUrl: 'https://example.com/login' };
writeFileSync(join(out, 'password-reset.html'), passwordResetTemplate({ recipientName: 'Asha', resetUrl: 'https://example.com/reset-password?token=demo', expiresInMinutes: 15 }).html);
writeFileSync(join(out, 'enrollment-new-account.html'), studentEnrollmentTemplate({ ...base, temporaryPassword: 'a1b2c3d4e5' }).html);
writeFileSync(join(out, 'enrollment-existing-account.html'), studentEnrollmentTemplate(base).html);
console.log(`Wrote previews to ${out}`);
