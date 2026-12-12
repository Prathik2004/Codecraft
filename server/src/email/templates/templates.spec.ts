import { passwordResetTemplate } from './password-reset.template';
import { assignmentPostedTemplate } from './assignment-posted.template';
import { classReminderTemplate } from './class-reminder.template';
import { invoiceReminderTemplate } from './invoice-reminder.template';
import { studentEnrollmentTemplate } from './student-enrollment.template';

describe('email templates', () => {
  it('renders the password reset email with the link, expiry and no enrolment wording', () => {
    const email = passwordResetTemplate({
      recipientName: 'Asha <b>',
      resetUrl: 'https://app.example.com/reset-password?token=abc',
      expiresInMinutes: 15,
    });
    expect(email.subject).toContain('Reset your');
    expect(email.text).toContain('https://app.example.com/reset-password?token=abc');
    expect(email.html).toContain('15 minutes');
    expect(email.html).toContain('Asha &lt;b&gt;');
    expect(email.html).not.toContain('enrolled');
  });

  it('renders a new-account enrolment email with the one-time password', () => {
    const email = studentEnrollmentTemplate({
      recipientName: 'Parent',
      recipientEmail: 'parent@example.com',
      teacherName: 'Teacher',
      learnerName: 'Learner',
      loginUrl: 'https://app.example.com/login',
      temporaryPassword: 'a1b2c3d4e5',
    });
    expect(email.subject).toContain('has been enrolled');
    expect(email.text).toContain('One-time password: a1b2c3d4e5');
    expect(email.html).toContain('a1b2c3d4e5');
    expect(email.html).not.toContain('reset-password');
  });

  it('renders an existing-account enrolment email without any password', () => {
    const email = studentEnrollmentTemplate({
      recipientName: 'Parent',
      recipientEmail: 'parent@example.com',
      teacherName: 'Teacher',
      learnerName: 'Learner',
      loginUrl: 'https://app.example.com/login',
    });
    expect(email.subject).toContain('has been added');
    expect(email.text).not.toContain('One-time password');
    expect(email.html).toContain('usual password');
  });
});

describe('reminder email templates', () => {

  it('shows the class time in the parent time zone with the join link', () => {
    const email = classReminderTemplate({
      recipientName: 'Asha',
      learnerName: 'Kabir <i>',
      teacherName: 'Mr. Rao',
      classTitle: 'Loops',
      scheduledAt: new Date('2026-12-14T11:00:00Z'),
      durationMinutes: 60,
      timeZone: 'Asia/Kolkata',
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
      portalUrl: 'https://app.example.com/parent',
    });
    expect(email.subject).toContain('Loops');
    expect(email.text).toContain('Monday, 14 December 2026 at 4:30 PM (Asia/Kolkata)');
    expect(email.html).toContain('https://meet.google.com/abc-defg-hij');
    expect(email.html).toContain('Kabir &lt;i&gt;');
  });

  it('falls back to UTC for an unknown time zone and to the portal without a link', () => {
    const email = classReminderTemplate({
      recipientName: 'Asha',
      learnerName: 'Kabir',
      teacherName: 'Mr. Rao',
      classTitle: 'Loops',
      scheduledAt: new Date('2026-12-14T11:00:00Z'),
      durationMinutes: 45,
      timeZone: 'Not/AZone',
      portalUrl: 'https://app.example.com/parent',
    });
    expect(email.text).toContain('11:00 AM (UTC)');
    expect(email.html).toContain('Open the timetable');
  });

  it('words due-soon, overdue and undated invoice reminders differently', () => {
    const base = {
      recipientName: 'Asha',
      learnerName: 'Kabir',
      teacherName: 'Mr. Rao',
      invoiceNumber: 'INV-1',
      description: 'Python · 8 classes',
      amountCents: 150000,
      currency: 'INR',
      issuedAt: new Date('2026-12-01T00:00:00Z'),
      timeZone: 'UTC',
      portalUrl: 'https://app.example.com/parent',
    };
    const dueAt = new Date('2026-12-15T00:00:00Z');
    const soon = invoiceReminderTemplate({ ...base, dueAt, stage: 'DUE_SOON' });
    expect(soon.subject).toBe('Payment reminder: invoice INV-1 is due 15 December 2026');
    expect(soon.text).toContain('₹1,500.00');

    const overdue = invoiceReminderTemplate({ ...base, dueAt, stage: 'OVERDUE' });
    expect(overdue.subject).toContain('Overdue');
    expect(overdue.html).toContain('An invoice is overdue');

    const undated = invoiceReminderTemplate({ ...base, stage: 'OVERDUE' });
    expect(undated.subject).not.toContain('Overdue');
    expect(undated.text).toContain('was issued on 1 December 2026');
  });

  it('names every learner in the new homework email', () => {
    const email = assignmentPostedTemplate({
      recipientName: 'Asha',
      learnerNames: ['Kabir', 'Meera'],
      teacherName: 'Mr. Rao',
      courseTitle: 'Python',
      assignmentTitle: 'Write a loop',
      timeZone: 'UTC',
      portalUrl: 'https://app.example.com/parent',
    });
    expect(email.subject).toBe('New homework for Kabir and Meera: Write a loop');
    expect(email.text).not.toContain('Due:');
  });
});
