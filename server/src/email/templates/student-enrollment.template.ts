import { BRAND_NAME, escapeHtml, renderLayout, type RenderedEmail } from './layout';

export interface StudentEnrollmentTemplateData {
  recipientName: string;
  recipientEmail: string;
  teacherName: string;
  learnerName: string;
  loginUrl: string;
  /** Present when a brand-new parent account was created for this learner. */
  temporaryPassword?: string;
}

/**
 * Sent when a teacher enrols a learner. Two variants:
 * - a new parent account with a one-time password, or
 * - an existing parent account that simply gains another learner.
 */
export function studentEnrollmentTemplate(data: StudentEnrollmentTemplateData): RenderedEmail {
  return data.temporaryPassword ? newAccountVariant(data, data.temporaryPassword) : existingAccountVariant(data);
}

function newAccountVariant(data: StudentEnrollmentTemplateData, temporaryPassword: string): RenderedEmail {
  const { recipientName, recipientEmail, teacherName, learnerName, loginUrl } = data;
  return {
    subject: `${learnerName} has been enrolled: your ${BRAND_NAME} account is ready`,
    text: [
      `Hello ${recipientName},`,
      '',
      `${teacherName} has enrolled ${learnerName} on ${BRAND_NAME} and created a parent account for you.`,
      '',
      `Sign-in email: ${recipientEmail}`,
      `One-time password: ${temporaryPassword}`,
      `Sign in: ${loginUrl}`,
      '',
      'You will be asked to choose your own password after signing in. The one-time password expires in 7 days.',
    ].join('\n'),
    html: renderLayout({
      preheader: `${teacherName} enrolled ${learnerName}. Sign in to see classes, attendance and fees.`,
      heading: `${learnerName} has been enrolled`,
      bodyHtml: `<p style="margin:0 0 12px 0">Hello ${escapeHtml(recipientName)},</p><p style="margin:0 0 16px 0">${escapeHtml(teacherName)} has enrolled <strong>${escapeHtml(learnerName)}</strong> and created a parent account for you. There you can follow classes, attendance, quiz results and fees.</p><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#f4f6f7;border-radius:10px"><tr><td style="padding:14px 16px;font-size:14px;line-height:1.8;color:#1d2124"><span style="color:#5d646b">Sign-in email</span><br><strong>${escapeHtml(recipientEmail)}</strong><br><span style="color:#5d646b">One-time password</span><br><strong style="font-family:Consolas,Menlo,monospace;font-size:16px;letter-spacing:.04em">${escapeHtml(temporaryPassword)}</strong></td></tr></table>`,
      button: { label: 'Sign in to your account', url: loginUrl },
      footnoteHtml: 'You will be asked to choose your own password after signing in. The one-time password expires in <strong>7 days</strong>.',
    }),
  };
}

function existingAccountVariant(data: StudentEnrollmentTemplateData): RenderedEmail {
  const { recipientName, teacherName, learnerName, loginUrl } = data;
  return {
    subject: `${learnerName} has been added to your ${BRAND_NAME} account`,
    text: [
      `Hello ${recipientName},`,
      '',
      `${teacherName} has enrolled ${learnerName} and added them to your existing ${BRAND_NAME} account.`,
      `Sign in with your usual password: ${loginUrl}`,
    ].join('\n'),
    html: renderLayout({
      preheader: `${teacherName} added ${learnerName} to your account.`,
      heading: `${learnerName} has been added`,
      bodyHtml: `<p style="margin:0 0 12px 0">Hello ${escapeHtml(recipientName)},</p><p style="margin:0">${escapeHtml(teacherName)} has enrolled <strong>${escapeHtml(learnerName)}</strong> and added them to your existing ${escapeHtml(BRAND_NAME)} account. Sign in with your usual password to see their classes.</p>`,
      button: { label: 'Sign in', url: loginUrl },
    }),
  };
}
