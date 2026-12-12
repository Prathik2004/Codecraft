import { detailsTable } from './class-reminder.template';
import { escapeHtml, renderLayout, type RenderedEmail } from './layout';
import { formatDateInZone, formatMoney } from './reminder-format';

/** DUE_SOON / OVERDUE need a due date; UNPAID is for invoices that were issued without one. */
export type InvoiceReminderStage = 'DUE_SOON' | 'OVERDUE' | 'UNPAID';

export interface InvoiceReminderTemplateData {
  recipientName: string;
  learnerName: string;
  teacherName: string;
  invoiceNumber: string;
  description: string;
  amountCents: number;
  currency: string;
  dueAt?: Date;
  issuedAt: Date;
  timeZone: string;
  stage: InvoiceReminderStage;
  portalUrl: string;
}

/** Sent to the parent a few days before an unpaid invoice is due, and again once it is overdue. */
export function invoiceReminderTemplate(
  data: InvoiceReminderTemplateData,
): RenderedEmail {
  const {
    recipientName,
    learnerName,
    teacherName,
    invoiceNumber,
    description,
    portalUrl,
  } = data;
  const amount = formatMoney(data.amountCents, data.currency);
  const issued = formatDateInZone(data.issuedAt, data.timeZone);
  const due = data.dueAt
    ? formatDateInZone(data.dueAt, data.timeZone)
    : undefined;
  const stage: InvoiceReminderStage = due ? data.stage : 'UNPAID';
  const overdue = stage !== 'DUE_SOON';
  const subject =
    stage === 'OVERDUE'
      ? `Overdue: invoice ${invoiceNumber} for ${learnerName} (${amount})`
      : stage === 'UNPAID'
        ? `Payment reminder: invoice ${invoiceNumber} for ${learnerName} (${amount})`
        : `Payment reminder: invoice ${invoiceNumber} is due ${due}`;
  const lead =
    stage === 'OVERDUE'
      ? `Invoice ${invoiceNumber} from ${teacherName} for ${learnerName} was due on ${due} and has not been marked as paid yet.`
      : stage === 'UNPAID'
        ? `Invoice ${invoiceNumber} from ${teacherName} for ${learnerName} was issued on ${issued} and has not been marked as paid yet.`
        : `Invoice ${invoiceNumber} from ${teacherName} for ${learnerName} is due on ${due}.`;
  const rows: Array<[string, string]> = [
    ['Invoice', invoiceNumber],
    ['For', description],
    ['Amount', amount],
    due ? ['Due', due] : ['Issued', issued],
  ];
  return {
    subject,
    text: [
      `Hello ${recipientName},`,
      '',
      lead,
      '',
      ...rows.slice(1).map(([label, value]) => `${label}: ${value}`),
      '',
      `See your invoices: ${portalUrl}`,
      '',
      `Already paid? Please let ${teacherName} know so they can mark it as received.`,
    ].join('\n'),
    html: renderLayout({
      preheader:
        stage === 'OVERDUE'
          ? `${amount} was due on ${due}.`
          : stage === 'UNPAID'
            ? `${amount} is still unpaid.`
            : `${amount} is due on ${due}.`,
      heading:
        stage === 'OVERDUE'
          ? 'An invoice is overdue'
          : overdue
            ? 'An invoice is still unpaid'
            : 'An invoice is due soon',
      bodyHtml: `<p style="margin:0 0 12px 0">Hello ${escapeHtml(recipientName)},</p><p style="margin:0 0 16px 0">${escapeHtml(lead)}</p>${detailsTable(rows)}`,
      button: { label: 'View invoices', url: portalUrl },
      footnoteHtml: `Already paid? Please let ${escapeHtml(teacherName)} know so they can mark it as received.`,
    }),
  };
}
