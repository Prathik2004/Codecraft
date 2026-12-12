import type { RequestHandler } from 'express';
import { BadRequestException } from '../http-error';

/**
 * Blocks NoSQL operator injection and prototype pollution before any route sees the request.
 *
 * MongoDB treats keys that start with `$` as query operators (`{"email": {"$ne": null}}`,
 * `$where`, `$regex`, `$expr`) and keys with `.` as nested paths. No legitimate request to this
 * API sends either, so any such key in the body, query string or route params is rejected.
 * `__proto__`, `constructor` and `prototype` are rejected too, as is deeply nested or very wide input
 * that only exists to burn CPU.
 */

const MAX_DEPTH = 8;
const MAX_KEYS = 2_000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function findUnsafeKey(value: unknown): string | undefined {
  let keysSeen = 0;
  const visit = (node: unknown, depth: number): string | undefined => {
    if (node === null || typeof node !== 'object') return undefined;
    if (depth > MAX_DEPTH) return '(nesting too deep)';
    if (Array.isArray(node)) {
      keysSeen += node.length;
      if (keysSeen > MAX_KEYS) return '(too many values)';
      for (const item of node) {
        const found = visit(item, depth + 1);
        if (found) return found;
      }
      return undefined;
    }
    for (const key of Object.keys(node)) {
      keysSeen += 1;
      if (keysSeen > MAX_KEYS) return '(too many values)';
      if (
        key.startsWith('$') ||
        key.includes('.') ||
        key.includes('\0') ||
        FORBIDDEN_KEYS.has(key)
      ) {
        return key;
      }
      const found = visit((node as Record<string, unknown>)[key], depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return visit(value, 0);
}

function containsNullByte(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\0');
  if (Array.isArray(value)) return value.some(containsNullByte);
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some(containsNullByte);
  }
  return false;
}

export const requestGuard: RequestHandler = (request, _response, next) => {
  const sources: Array<[string, unknown]> = [
    ['body', request.body],
    ['query', request.query],
    ['params', request.params],
  ];
  for (const [source, value] of sources) {
    const unsafeKey = findUnsafeKey(value);
    if (unsafeKey) {
      next(
        new BadRequestException(
          `The request ${source} contains a field name that is not allowed.`,
        ),
      );
      return;
    }
    if (containsNullByte(value)) {
      next(
        new BadRequestException(
          `The request ${source} contains characters that are not allowed.`,
        ),
      );
      return;
    }
  }
  next();
};

/** Escapes user text for use inside a RegExp, so search terms cannot inject patterns (ReDoS). */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Turns free-text search input into a safe, bounded, case-insensitive literal pattern.
 * Use it for any future search box: `{ name: { $regex: safeSearchPattern(q) } }`.
 */
export function safeSearchPattern(value: unknown, maxLength = 100): RegExp {
  if (typeof value !== 'string') {
    throw new BadRequestException('Search text must be a string.');
  }
  const trimmed = value.trim().slice(0, maxLength);
  return new RegExp(escapeRegex(trimmed), 'i');
}
