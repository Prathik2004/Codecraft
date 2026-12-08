export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export const BRAND_NAME = 'Codecraft Learning';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface EmailLayoutOptions {
  /** Short line shown in inbox previews. */
  preheader: string;
  heading: string;
  /** Pre-escaped HTML paragraphs / blocks that make up the body. */
  bodyHtml: string;
  button?: { label: string; url: string };
  /** Pre-escaped HTML shown under the button in a muted style. */
  footnoteHtml?: string;
}

/** Shared, email-client-safe (table + inline style) frame used by every template. */
export function renderLayout(options: EmailLayoutOptions): string {
  const button = options.button
    ? `<tr><td style="padding:8px 32px 8px 32px"><a href="${escapeHtml(options.button.url)}" style="display:inline-block;background:#136a80;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;line-height:1;padding:15px 26px;border-radius:10px">${escapeHtml(options.button.label)}</a></td></tr>`
    : '';
  const footnote = options.footnoteHtml
    ? `<tr><td style="padding:16px 32px 0 32px;font-size:13px;line-height:1.6;color:#5d646b">${options.footnoteHtml}</td></tr>`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(options.heading)}</title></head>
<body style="margin:0;padding:0;background:#eef1f3;font-family:Segoe UI,Helvetica,Arial,sans-serif">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(options.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f3"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#1b1d1f;padding:22px 32px;color:#ffffff;font-size:18px;font-weight:700;letter-spacing:.01em">${escapeHtml(BRAND_NAME)}</td></tr>
<tr><td style="height:4px;background:#1985a1;line-height:4px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:30px 32px 6px 32px;color:#1d2124;font-size:24px;line-height:1.25;font-weight:700">${escapeHtml(options.heading)}</td></tr>
<tr><td style="padding:8px 32px 18px 32px;color:#33373b;font-size:15px;line-height:1.7">${options.bodyHtml}</td></tr>
${button}
${footnote}
<tr><td style="padding:28px 32px 30px 32px;color:#8d9096;font-size:12px;line-height:1.6;border-top:0">You are receiving this email because of activity on your ${escapeHtml(BRAND_NAME)} account.</td></tr>
</table></td></tr></table></body></html>`;
}
