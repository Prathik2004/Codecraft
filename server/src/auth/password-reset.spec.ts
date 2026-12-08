import { createHash } from 'node:crypto';
import { UserModel } from '../db/models';
import { AuthService } from './auth.service';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('AuthService password reset', () => {
  const sendPasswordResetEmail = jest.fn();
  let service: AuthService;

  beforeEach(() => {
    sendPasswordResetEmail.mockReset().mockResolvedValue(undefined);
    service = new AuthService({ sendPasswordResetEmail });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('emails a link token to the account and stores only its hash with a 15 minute expiry', async () => {
    jest.spyOn(UserModel, 'findOne').mockResolvedValue({
      _id: 'user-1',
      email: 'parent@example.com',
      name: 'Parent',
    } as never);
    const update = jest
      .spyOn(UserModel, 'updateOne')
      .mockResolvedValue({ modifiedCount: 1 } as never);

    const before = Date.now();
    await service.requestPasswordReset('parent@example.com');

    const sent = sendPasswordResetEmail.mock.calls[0][0] as {
      recipientEmail: string;
      token: string;
      expiresInMinutes: number;
    };
    expect(sent.recipientEmail).toBe('parent@example.com');
    expect(sent.expiresInMinutes).toBe(15);

    const stored = (
      update.mock.calls[0][1] as {
        $set: { passwordResetTokenHash: string; passwordResetExpiresAt: Date };
      }
    ).$set;
    expect(stored.passwordResetTokenHash).toBe(sha256(sent.token));
    expect(stored.passwordResetTokenHash).not.toContain(sent.token);
    const lifetime = stored.passwordResetExpiresAt.getTime() - before;
    expect(lifetime).toBeGreaterThan(14 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(15 * 60_000 + 1_000);
  });

  it('sends nothing and does not reveal anything for an unknown email', async () => {
    jest.spyOn(UserModel, 'findOne').mockResolvedValue(null as never);
    const update = jest.spyOn(UserModel, 'updateOne');

    await expect(
      service.requestPasswordReset('nobody@example.com'),
    ).resolves.toBeUndefined();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('invalidates the link when the email could not be delivered', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(UserModel, 'findOne').mockResolvedValue({
      _id: 'user-1',
      email: 'parent@example.com',
      name: 'Parent',
    } as never);
    const update = jest
      .spyOn(UserModel, 'updateOne')
      .mockResolvedValue({ modifiedCount: 1 } as never);
    sendPasswordResetEmail.mockRejectedValue(new Error('boom'));

    await service.requestPasswordReset('parent@example.com');

    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][1]).toEqual({
      $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 },
    });
  });

  it('consumes an unexpired token and stores a bcrypt hash of the new password', async () => {
    const find = jest
      .spyOn(UserModel, 'findOneAndUpdate')
      .mockResolvedValue({ _id: 'user-1' } as never);

    await service.resetPassword('t'.repeat(43), 'a-new-password');

    const [filter, update] = find.mock.calls[0] as [
      { passwordResetTokenHash: string; passwordResetExpiresAt: { $gt: Date } },
      {
        $set: { passwordHash: string };
        $unset: Record<string, number>;
      },
    ];
    expect(filter.passwordResetTokenHash).toBe(sha256('t'.repeat(43)));
    expect(filter.passwordResetExpiresAt.$gt).toBeInstanceOf(Date);
    expect(update.$set.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(update.$set.passwordHash).not.toContain('a-new-password');
    expect(update.$unset.passwordResetTokenHash).toBe(1);
    expect(update.$unset.refreshTokenHash).toBe(1);
  });

  it('rejects a link that is expired or was already used', async () => {
    jest.spyOn(UserModel, 'findOneAndUpdate').mockResolvedValue(null as never);

    await expect(
      service.resetPassword('t'.repeat(43), 'a-new-password'),
    ).rejects.toThrow('invalid, has expired, or was already used');
  });
});
