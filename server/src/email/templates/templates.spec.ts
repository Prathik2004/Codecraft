import { passwordResetTemplate } from './password-reset.template';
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
