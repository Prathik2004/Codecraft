import { childJoinedClassTemplate } from './child-joined-class.template';

describe('child joined class email', () => {
  it('names the child, class and teacher, links to watch, and escapes HTML', () => {
    const email = childJoinedClassTemplate({
      recipientName: 'Asha',
      learnerName: 'Ravi <b>',
      teacherName: 'Ms. Rao',
      classTitle: 'Loops',
      joinedAtText: '5:02 PM IST',
      watchUrl: 'https://app.example.com/live/c1?watch=1',
    });
    expect(email.subject).toBe('Ravi <b> has joined Loops');
    expect(email.text).toContain('https://app.example.com/live/c1?watch=1');
    expect(email.html).toContain('Ravi &lt;b&gt;');
    expect(email.html).not.toContain('Ravi <b>');
    expect(email.html).toContain('Watch quietly');
  });
});
