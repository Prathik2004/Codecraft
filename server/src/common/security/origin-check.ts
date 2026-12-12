import type { RequestHandler } from 'express';
import { ForbiddenException } from '../http-error';

/**
 * CSRF guard for the routes that authenticate with the refresh-token cookie (refresh, logout).
 * Browsers attach cookies to cross-site requests, so these routes only accept requests whose
 * Origin is the frontend. Routes that use the Authorization header are not exposed to CSRF.
 * Requests with no Origin header (curl, server-to-server) carry no browser cookies by accident,
 * so they are allowed.
 */
export function requireTrustedOrigin(
  allowedOrigin: () => string | undefined = () => process.env.FRONTEND_URL,
): RequestHandler {
  return (request, _response, next) => {
    const allowed = allowedOrigin();
    const origin = request.header('origin');
    const fetchSite = request.header('sec-fetch-site');
    if (origin && origin !== allowed) {
      next(new ForbiddenException('This request came from an untrusted site.'));
      return;
    }
    if (!origin && fetchSite === 'cross-site') {
      next(new ForbiddenException('This request came from an untrusted site.'));
      return;
    }
    next();
  };
}
