import type { Request, RequestHandler, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { auditContext, type AuditContext } from './audit-context';
import {
  AuditAction,
  AuditCategory,
  AuditOutcome,
  type AuditError,
  type AuditHttpDetails,
} from './audit-log.schema';
import { sanitizeForAudit } from './audit-redact';
import { recordAuditEntry } from './audit-writer';

/** Paths that are polled by infrastructure and would only add noise. */
const UNAUDITED_PATHS = new Set(['/health']);
/** Paths whose query string carries one-time credentials (the Google OAuth code and state). */
const QUERY_REDACTED_PATHS = new Set(['/api/v1/gmail/oauth/callback']);

/** Set by the error handler so the request's audit entry can say why it failed. */
export const AUDIT_ERROR_LOCAL = 'auditError';

function uploadedFiles(request: Request): AuditHttpDetails['files'] {
  const describe = (file: Express.Multer.File) => ({
    field: file.fieldname,
    name: file.originalname,
    type: file.mimetype,
    size: file.size,
  });
  if (request.file) return [describe(request.file)];
  const files = request.files;
  if (!files) return undefined;
  const list = Array.isArray(files) ? files : Object.values(files).flat();
  return list.length ? list.slice(0, 20).map(describe) : undefined;
}

function matchedRoute(request: Request): string | undefined {
  const routePath = (request.route as { path?: unknown } | undefined)?.path;
  return typeof routePath === 'string'
    ? `${request.baseUrl}${routePath}`
    : undefined;
}

function hasContent(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    !(typeof value === 'object' && Object.keys(value).length === 0)
  );
}

function recordRequest(
  request: Request,
  response: Response,
  context: AuditContext,
  startedAt: bigint,
  aborted: boolean,
): void {
  const statusCode = response.statusCode;
  const failed = aborted || statusCode >= 400;
  const reportedError = response.locals[AUDIT_ERROR_LOCAL] as
    AuditError | undefined;
  const actorId = context.actorId ?? request.user?.id ?? null;
  const query = QUERY_REDACTED_PATHS.has(request.path)
    ? undefined
    : sanitizeForAudit(request.query);
  const body = sanitizeForAudit(request.body);

  void auditContext.run(context, () =>
    recordAuditEntry({
      category: AuditCategory.HTTP,
      action: AuditAction.HTTP_REQUEST,
      outcome: failed ? AuditOutcome.FAILURE : AuditOutcome.SUCCESS,
      actorId,
      actorRole: (context.actorRole ??
        request.user?.role ??
        'ANONYMOUS') as never,
      entity: 'HttpRequest',
      entityId: context.requestId,
      http: {
        method: request.method,
        path: request.originalUrl.split('?')[0].slice(0, 1_000),
        route: matchedRoute(request),
        statusCode,
        durationMs:
          Math.round(Number(process.hrtime.bigint() - startedAt) / 10_000) /
          100,
        ...(hasContent(query)
          ? { query: query as Record<string, unknown> }
          : {}),
        ...(hasContent(body) ? { body } : {}),
        ...(uploadedFiles(request) ? { files: uploadedFiles(request) } : {}),
        ...(aborted ? { aborted: true } : {}),
      },
      ...(failed
        ? {
            error: reportedError ?? {
              statusCode,
              ...(aborted ? { code: 'CLIENT_ABORTED' } : {}),
            },
          }
        : {}),
    }),
  );
}

/**
 * Gives every request an id and an audit context (actor, IP, user agent) that data changes and
 * emails pick up, and writes one HTTP audit entry per request when the response is done.
 */
export const auditContextMiddleware: RequestHandler = (
  request,
  response,
  next,
) => {
  const suppliedId = request.header('x-request-id');
  const requestId =
    suppliedId && /^[a-zA-Z0-9._:-]{1,128}$/.test(suppliedId)
      ? suppliedId
      : randomUUID();
  response.setHeader('x-request-id', requestId);

  const context: AuditContext = {
    requestId,
    actorRole: 'ANONYMOUS',
    ip: request.ip,
    userAgent: request.get('user-agent')?.slice(0, 512),
  };

  if (!UNAUDITED_PATHS.has(request.path)) {
    const startedAt = process.hrtime.bigint();
    let recorded = false;
    const finish = (aborted: boolean) => {
      if (recorded) return;
      recorded = true;
      recordRequest(request, response, context, startedAt, aborted);
    };
    response.once('finish', () => finish(false));
    response.once('close', () => finish(!response.writableFinished));
  }

  auditContext.run(context, next);
};
