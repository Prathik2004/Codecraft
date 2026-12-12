import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

/**
 * Shared rate limiters. Every limiter answers with the API's normal JSON error shape.
 *
 * The counters live in process memory, which is right for a single API instance. If the API ever
 * runs on more than one instance (or in cluster mode), give each limiter a shared store such as
 * `rate-limit-redis`, otherwise each instance counts separately and the limits multiply.
 */

type KeyBy = 'ip' | 'user' | 'email';

interface LimiterOptions {
  windowMs: number;
  limit: number;
  message: string;
  /** What one "bucket" is: the caller's IP (default), the signed-in user, or the email in the body. */
  keyBy?: KeyBy;
  /** Requests that should not count, for example reads under the write limiter. */
  skip?: (request: Request) => boolean;
}

function clientIp(request: Request): string {
  // ipKeyGenerator groups IPv6 addresses by /56 so one client cannot rotate through its range.
  return ipKeyGenerator(
    request.ip ?? request.socket.remoteAddress ?? 'unknown',
  );
}

function keyFor(keyBy: KeyBy, request: Request): string {
  if (keyBy === 'user' && request.user?.id) return `user:${request.user.id}`;
  if (keyBy === 'email') {
    const body: unknown = request.body;
    const email =
      typeof body === 'object' && body !== null && 'email' in body
        ? body.email
        : undefined;
    if (typeof email === 'string' && email.trim()) {
      return `email:${email.trim().toLowerCase().slice(0, 254)}`;
    }
  }
  return `ip:${clientIp(request)}`;
}

export function createRateLimiter(options: LimiterOptions): RequestHandler {
  const keyBy = options.keyBy ?? 'ip';
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: options.skip,
    keyGenerator: (request) => keyFor(keyBy, request),
    handler: (_request, response) => {
      response.status(429).json({
        statusCode: 429,
        message: options.message,
        code: 'RATE_LIMIT_EXCEEDED',
      });
    },
  });
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const isRead = (request: Request) =>
  request.method === 'GET' ||
  request.method === 'HEAD' ||
  request.method === 'OPTIONS';

/** Every API request, per IP. Generous enough for a busy portal page, low enough to blunt floods. */
export const globalApiLimiter = createRateLimiter({
  windowMs: MINUTE,
  limit: 300,
  message: 'Too many requests. Wait a minute before trying again.',
});

/** Creates, updates and deletes by one signed-in account. Mount after `authenticate`. */
export const accountWriteLimiter = createRateLimiter({
  windowMs: MINUTE,
  limit: 60,
  keyBy: 'user',
  skip: isRead,
  message:
    'You are making changes too quickly. Wait a minute before trying again.',
});

/** Routes that send email on the account's behalf (invites, resends). Mount after `authenticate`. */
export const emailSendLimiter = createRateLimiter({
  windowMs: HOUR,
  limit: 20,
  keyBy: 'user',
  message: 'Too many emails sent in the last hour. Try again later.',
});

/** File uploads by one account. Mount after `authenticate`. */
export const uploadLimiter = createRateLimiter({
  windowMs: 10 * MINUTE,
  limit: 30,
  keyBy: 'user',
  message: 'Too many uploads. Wait a few minutes before uploading again.',
});

export const loginIpLimiter = createRateLimiter({
  windowMs: MINUTE,
  limit: 5,
  message: 'Too many sign-in attempts. Wait a minute before trying again.',
});

/** Failed and successful sign-ins for one email from any IP, which stops distributed guessing. */
export const loginAccountLimiter = createRateLimiter({
  windowMs: 15 * MINUTE,
  limit: 10,
  keyBy: 'email',
  message:
    'Too many sign-in attempts for this account. Wait 15 minutes, or reset your password.',
});

export const registrationLimiter = createRateLimiter({
  windowMs: MINUTE,
  limit: 3,
  message:
    'Too many account creation attempts. Wait a minute before trying again.',
});

export const registrationDailyLimiter = createRateLimiter({
  windowMs: 24 * HOUR,
  limit: 20,
  message:
    'Too many accounts created from this network today. Try again tomorrow.',
});

export const refreshLimiter = createRateLimiter({
  windowMs: MINUTE,
  limit: 10,
  message:
    'Too many session refresh requests. Wait a minute before trying again.',
});

export const passwordResetIpLimiter = createRateLimiter({
  windowMs: MINUTE,
  limit: 3,
  message:
    'Too many password reset requests. Wait a minute before trying again.',
});

/** Reset emails to one address. Stops the reset form being used to flood someone's inbox. */
export const passwordResetAccountLimiter = createRateLimiter({
  windowMs: HOUR,
  limit: 5,
  keyBy: 'email',
  message:
    'Too many password reset requests for this account. Try again in an hour.',
});

export const changePasswordLimiter = createRateLimiter({
  windowMs: 15 * MINUTE,
  limit: 5,
  keyBy: 'user',
  message:
    'Too many password change attempts. Wait 15 minutes before trying again.',
});

export const enquiryLimiter = createRateLimiter({
  windowMs: MINUTE,
  limit: 5,
  message: 'Too many enquiries. Wait a minute before trying again.',
});

export const enquiryDailyLimiter = createRateLimiter({
  windowMs: 24 * HOUR,
  limit: 30,
  message: 'Too many enquiries from this network today. Try again tomorrow.',
});
