export function isPasswordWithinBcryptLimit(password: string): boolean {
  return Buffer.byteLength(password, 'utf8') <= 72;
}
