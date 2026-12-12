/**
 * Limits for the live-class Socket.IO server. Socket.IO connections and events never pass through
 * Express, so the HTTP rate limiters and request guard in `common/security` do not cover them.
 *
 * Counters live in process memory, like the HTTP limiters. That is right for one API process.
 */

export interface LiveConnectionLimits {
  /** Open sockets allowed at once from one client IP (a family or classroom can share one). */
  maxSocketsPerIp: number;
  /** Open sockets allowed at once for one signed-in account (a few tabs or devices). */
  maxSocketsPerUser: number;
  /** New connection attempts allowed from one IP per minute, including failed sign-ins. */
  connectsPerIpPerMinute: number;
}

export const DEFAULT_LIVE_LIMITS: LiveConnectionLimits = {
  maxSocketsPerIp: 30,
  maxSocketsPerUser: 6,
  connectsPerIpPerMinute: 60,
};

/**
 * The caller's IP, honouring the same number of trusted proxy hops as Express's `trust proxy`
 * (TRUST_PROXY). With 0 hops the socket's own address is used and X-Forwarded-For is ignored, so a
 * client cannot pick its own bucket by sending a fake header.
 */
export function clientAddress(
  socketAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trustProxy: number,
): string {
  const direct = socketAddress || 'unknown';
  if (!trustProxy || !forwardedFor) return direct;
  const hops = (
    Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor
  )
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  // The chain is "client, proxy1, proxy2" and the socket peer is the last proxy. Trusting N hops
  // means the address N entries from the right (counting the socket peer) is the real client.
  const chain = [...hops, direct];
  return chain[Math.max(chain.length - 1 - trustProxy, 0)] ?? direct;
}

/** Counts open sockets per key (an IP or a user id). */
export class OpenSocketCounter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly max: number) {}

  hasRoom(key: string): boolean {
    return (this.counts.get(key) ?? 0) < this.max;
  }

  add(key: string): void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  remove(key: string): void {
    const next = (this.counts.get(key) ?? 0) - 1;
    if (next > 0) this.counts.set(key, next);
    else this.counts.delete(key);
  }
}

/** Fixed-window counter: at most `limit` hits per key in each window. */
export function windowLimiter(
  limit: number,
  windowMs: number,
  now: () => number = Date.now,
) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string): boolean => {
    const time = now();
    const current = windows.get(key);
    if (!current || time - current.start >= windowMs) {
      // Drop stale windows now and then so the map cannot grow without bound.
      if (windows.size > 10_000) {
        for (const [entryKey, entry] of windows) {
          if (time - entry.start >= windowMs) windows.delete(entryKey);
        }
      }
      windows.set(key, { start: time, count: 1 });
      return true;
    }
    if (current.count >= limit) return false;
    current.count += 1;
    return true;
  };
}

const MAX_DEPTH = 12;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Finds a key that must never reach MongoDB or a plain object merge: `$` operators, dotted paths,
 * null bytes and prototype keys. Binary values (Yjs updates) are skipped, and the overall size is
 * already capped by the server's `maxHttpBufferSize`.
 */
export function findUnsafeSocketKey(value: unknown): string | undefined {
  const visit = (node: unknown, depth: number): string | undefined => {
    if (node === null || typeof node !== 'object') return undefined;
    if (ArrayBuffer.isView(node) || node instanceof ArrayBuffer)
      return undefined;
    if (depth > MAX_DEPTH) return '(nesting too deep)';
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = visit(item, depth + 1);
        if (found) return found;
      }
      return undefined;
    }
    for (const key of Object.keys(node)) {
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
