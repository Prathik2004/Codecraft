import { escapeHtml, renderLayout, type RenderedEmail } from './layout';

export interface ChildJoinedClassTemplateData {
  recipientName: string;
  learnerName: string;
  teacherName: string;
  classTitle: string;
  joinedAtText: string;
  watchUrl: string;
}

/** Tells a parent their child has joined a live class, with a link to watch quietly. */
export function childJoinedClassTemplate(
  data: ChildJoinedClassTemplateData,
): RenderedEmail {
  const {
    recipientName,
    learnerName,
    teacherName,
    classTitle,
    joinedAtText,
    watchUrl,
  } = data;
  return {
    subject: `${learnerName} has joined ${classTitle}`,
    text: [
      `Hello ${recipientName},`,
      '',
      `${learnerName} joined the live class "${classTitle}" with ${teacherName} at ${joinedAtText}.`,
      'You can watch quietly from another device here (your camera and microphone stay off):',
      watchUrl,
    ].join('\n'),
    html: renderLayout({
      preheader: `${learnerName} is in class with ${teacherName}.`,
      heading: `${learnerName} is in class`,
      bodyHtml: `<p style="margin:0 0 12px 0">Hello ${escapeHtml(recipientName)},</p><p style="margin:0">${escapeHtml(learnerName)} joined the live class <strong>${escapeHtml(classTitle)}</strong> with ${escapeHtml(teacherName)} at ${escapeHtml(joinedAtText)}.</p>`,
      button: { label: 'Watch quietly', url: watchUrl },
      footnoteHtml:
        'Watching keeps your camera and microphone off. The teacher can see that a parent is watching.',
    }),
  };
}
