import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypts Gmail refresh tokens at rest with AES-256-GCM. The key is 32 random bytes from
 * `GMAIL_TOKEN_ENCRYPTION_KEY` (base64, e.g. `openssl rand -base64 32`). Stored format:
 * `v1.<iv>.<auth tag>.<ciphertext>` (base64url parts), so the scheme can change later.
 */

const VERSION = 'v1';

export function tokenEncryptionKey(
  value = process.env.GMAIL_TOKEN_ENCRYPTION_KEY,
): Buffer {
  const key = Buffer.from(value?.trim() ?? '', 'base64');
  if (key.length !== 32) {
    throw new Error(
      'GMAIL_TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as base64 (openssl rand -base64 32)',
    );
  }
  return key;
}

export function encryptToken(
  plain: string,
  key = tokenEncryptionKey(),
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), data]
    .map((part) =>
      typeof part === 'string' ? part : part.toString('base64url'),
    )
    .join('.');
}

export function decryptToken(
  sealed: string,
  key = tokenEncryptionKey(),
): string {
  const [version, iv, tag, data] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || data === undefined) {
    throw new Error('Unrecognised encrypted token format');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
