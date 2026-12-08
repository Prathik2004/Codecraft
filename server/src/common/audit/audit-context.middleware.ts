import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { auditContext } from './audit-context';

export const auditContextMiddleware: RequestHandler = (
  request,
  _response,
  next,
) => {
  const suppliedId = request.header('x-request-id');
  const requestId =
    suppliedId && /^[a-zA-Z0-9._:-]{1,128}$/.test(suppliedId)
      ? suppliedId
      : randomUUID();
  auditContext.run(
    {
      requestId,
      actorRole: 'ANONYMOUS',
      ip: request.ip,
      userAgent: request.get('user-agent')?.slice(0, 512),
    },
    next,
  );
};
