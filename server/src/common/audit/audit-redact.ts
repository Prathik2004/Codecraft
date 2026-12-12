import { Types } from 'mongoose';

/** Keys whose values are never written to the audit log (passwords, tokens, API keys, cookies). */
export const SECRET_KEY =
  /(password|token|secret|hash|authorization|cookie|api[-_]?key|otp)/i;

/**
 * Turns any value into something safe and small enough to store in an audit entry:
 * secret keys are dropped, binary and data: URLs are replaced, long strings and big arrays are cut.
 */
export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Types.ObjectId) return value.toHexString();
  if (Buffer.isBuffer(value)) return '[binary data omitted]';
  if (typeof value === 'string') {
    if (value.startsWith('data:')) return '[embedded data omitted]';
    return value.length > 2_000 ? `${value.slice(0, 2_000)}…` : value;
  }
  if (typeof value === 'function' || typeof value === 'symbol')
    return undefined;
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) {
    if (depth >= 5) return `[${value.length} items]`;
    return value.slice(0, 50).map((item) => sanitizeForAudit(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= 5) return '[nested object omitted]';
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !SECRET_KEY.test(key))
        .slice(0, 100)
        .map(([key, child]) => [key, sanitizeForAudit(child, depth + 1)]),
    );
  }
  return value;
}

/** Short, single-line error text with anything that looks like a bearer token or key removed. */
export function auditErrorMessage(error: unknown): string | undefined {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : undefined;
  if (!raw) return undefined;
  return (
    raw
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
      // Google OAuth access tokens (ya29.…) and refresh tokens (1//…).
      .replace(/ya29\.[\w.-]+/g, '[redacted]')
      .replace(/\b1\/\/[\w-]{20,}/g, '[redacted]')
      .slice(0, 1_000)
  );
}
