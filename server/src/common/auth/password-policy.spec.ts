import { isPasswordWithinBcryptLimit } from './password-policy';

describe('isPasswordWithinBcryptLimit', () => {
  it('accepts a password at the 72-byte bcrypt boundary', () => {
    expect(isPasswordWithinBcryptLimit('a'.repeat(72))).toBe(true);
  });

  it('counts UTF-8 bytes rather than JavaScript characters', () => {
    expect(isPasswordWithinBcryptLimit('é'.repeat(37))).toBe(false);
  });
});
