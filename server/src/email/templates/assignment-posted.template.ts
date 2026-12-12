import { detailsTable } from './class-reminder.template';
import { escapeHtml, renderLayout, type RenderedEmail } from './layout';
import { formatDateTimeInZone } from './reminder-format';

export interface AssignmentPostedTemplateData {
  recipientName: string;
  /** One or more of the parent's learners who received the assignment. */
  learnerNames: string[];
  teacherName: string;
  courseTitle: string;
  assignmentTitle: string;
  dueAt?: Date;
  timeZone: string;
  portalUrl: string;
}

/** Sent to parents when a teacher posts new homework for their learner. */
export function assignmentPostedTemplate(
  data: AssignmentPostedTemplateData,
): RenderedEmail {
  const {
    recipientName,
    teacherName,
    courseTitle,
    assignmentTitle,
    portalUrl,
  } = data;
  const learners = joinNames(data.learnerNames);
  const due = data.dueAt
    ? formatDateTimeInZone(data.dueAt, data.timeZone)
    : undefined;
  const rows: Array<[string, string]> = [
    ['Assignment', assignmentTitle],
    ['Course', courseTitle],
    ...(due ? ([['Due', due]] as Array<[string, string]>) : []),
  ];
  return {
    subject: `New homework for ${learners}: ${assignmentTitle}`,
    text: [
      `Hello ${recipientName},`,
      '',
      `${teacherName} has posted new homework for ${learners}.`,
      '',
      ...rows.map(([label, value]) => `${label}: ${value}`),
      '',
      `Open the homework: ${portalUrl}`,
    ].join('\n'),
    html: renderLayout({
      preheader: due
        ? `${assignmentTitle}, due ${due}.`
        : `${assignmentTitle} in ${courseTitle}.`,
      heading: 'New homework posted',
      bodyHtml: `<p style="margin:0 0 12px 0">Hello ${escapeHtml(recipientName)},</p><p style="margin:0 0 16px 0">${escapeHtml(teacherName)} has posted new homework for <strong>${escapeHtml(learners)}</strong>.</p>${detailsTable(rows)}`,
      button: { label: 'Open homework', url: portalUrl },
    }),
  };
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'your learner';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
