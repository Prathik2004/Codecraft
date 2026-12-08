import { BRAND_NAME, escapeHtml, renderLayout, type RenderedEmail } from './layout';

export interface PasswordResetTemplateData {
  recipientName: string;
  resetUrl: string;
  expiresInMinutes: number;
}

/** "Forgot password" email: one link, short expiry, single use. */
export function passwordResetTemplate(data: PasswordResetTemplateData): RenderedEmail {
  const { recipientName, resetUrl, expiresInMinutes } = data;
  return {
    subject: `Reset your ${BRAND_NAME} password`,
    text: [
      `Hello ${recipientName},`,
      '',
      `We received a request to reset the password for your ${BRAND_NAME} account.`,
      `Choose a new password here (valid for ${expiresInMinutes} minutes, one use only):`,
      resetUrl,
      '',
      'If you did not ask for this, you can ignore this email. Your password will not change.',
    ].join('\n'),
    html: renderLayout({
      preheader: `Your reset link works for ${expiresInMinutes} minutes.`,
      heading: 'Reset your password',
      bodyHtml: `<p style="margin:0 0 12px 0">Hello ${escapeHtml(recipientName)},</p><p style="margin:0">We received a request to reset the password for your ${escapeHtml(BRAND_NAME)} account. Use the button below to choose a new one.</p>`,
      button: { label: 'Choose a new password', url: resetUrl },
      footnoteHtml: `This link is valid for <strong>${expiresInMinutes} minutes</strong> and can be used once. If you did not ask for this, you can safely ignore this email. Your password will not change.`,
    }),
  };
}
