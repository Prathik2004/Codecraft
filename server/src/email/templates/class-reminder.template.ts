import { escapeHtml, renderLayout, type RenderedEmail } from './layout';
import { formatDateTimeInZone } from './reminder-format';

export interface ClassReminderTemplateData {
  recipientName: string;
  learnerName: string;
  teacherName: string;
  classTitle: string;
  scheduledAt: Date;
  durationMinutes: number;
  /** The parent's time zone, used to show the start time. */
  timeZone: string;
  meetingUrl?: string;
  portalUrl: string;
}

/** Sent to the parent ahead of each scheduled class. */
export function classReminderTemplate(
  data: ClassReminderTemplateData,
): RenderedEmail {
  const {
    recipientName,
    learnerName,
    teacherName,
    classTitle,
    durationMinutes,
    meetingUrl,
    portalUrl,
  } = data;
  const when = formatDateTimeInZone(data.scheduledAt, data.timeZone);
  return {
    subject: `Reminder: ${learnerName}'s class "${classTitle}" is coming up`,
    text: [
      `Hello ${recipientName},`,
      '',
      `${learnerName} has a class with ${teacherName} coming up.`,
      '',
      `Class: ${classTitle}`,
      `When: ${when}`,
      `Length: ${durationMinutes} minutes`,
      ...(meetingUrl ? [`Join link: ${meetingUrl}`] : []),
      '',
      `See the timetable: ${portalUrl}`,
    ].join('\n'),
    html: renderLayout({
      preheader: `${classTitle} with ${teacherName}, ${when}.`,
      heading: `${learnerName}'s class is coming up`,
      bodyHtml: `<p style="margin:0 0 12px 0">Hello ${escapeHtml(recipientName)},</p><p style="margin:0 0 16px 0"><strong>${escapeHtml(learnerName)}</strong> has a class with ${escapeHtml(teacherName)} coming up.</p>${detailsTable(
        [
          ['Class', classTitle],
          ['When', when],
          ['Length', `${durationMinutes} minutes`],
        ],
      )}`,
      button: meetingUrl
        ? { label: 'Join the class', url: meetingUrl }
        : { label: 'Open the timetable', url: portalUrl },
      footnoteHtml: meetingUrl
        ? `Use the button above to join at the start time. You can also see the timetable in your <a href="${escapeHtml(portalUrl)}" style="color:#136a80">parent portal</a>.`
        : 'If you need to cancel, please do it from the parent portal as early as you can.',
    }),
  };
}

/** Grey label/value box used by the reminder emails. Values are escaped here. */
export function detailsTable(rows: Array<[string, string]>): string {
  const body = rows
    .map(
      ([label, value]) =>
        `<span style="color:#5d646b">${escapeHtml(label)}</span><br><strong>${escapeHtml(value)}</strong>`,
    )
    .join('<br>');
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#f4f6f7;border-radius:10px"><tr><td style="padding:14px 16px;font-size:14px;line-height:1.8;color:#1d2124">${body}</td></tr></table>`;
}
