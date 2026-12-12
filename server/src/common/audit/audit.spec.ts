import express from 'express';
import request from 'supertest';
import { auditContext, runAsAuditActor, setAuditActor } from './audit-context';
import {
  AUDIT_ERROR_LOCAL,
  auditContextMiddleware,
} from './audit-context.middleware';
import { AuditAction, AuditCategory, AuditOutcome } from './audit-log.schema';
import { auditErrorMessage, sanitizeForAudit } from './audit-redact';
import * as writer from './audit-writer';

describe('audit redaction', () => {
  it('drops passwords, tokens and secrets at any depth', () => {
    expect(
      sanitizeForAudit({
        email: 'a@example.com',
        password: 'hunter2',
        newPassword: 'x',
        temporaryPassword: 'y',
        refreshToken: 'z',
        nested: { apiKey: 'k', passwordHash: 'h', keep: 1 },
      }),
    ).toEqual({ email: 'a@example.com', nested: { keep: 1 } });
  });

  it('removes bearer tokens and Google OAuth tokens from error text', () => {
    expect(
      auditErrorMessage(
        new Error(
          'Bearer abc.def failed with ya29.a0AfH6SM-x_y and 1//0gAbCdEfGhIjKlMnOpQrStUv',
        ),
      ),
    ).toBe('Bearer [redacted] failed with [redacted] and [redacted]');
  });
});

describe('audit context', () => {
  it('keeps request id, IP and user agent when acting as a user', async () => {
    await auditContext.run(
      { requestId: 'req-1', ip: '1.2.3.4', userAgent: 'jest' },
      async () => {
        const inner = await runAsAuditActor('user-1', 'TEACHER', () =>
          Promise.resolve(auditContext.getStore()),
        );
        expect(inner).toEqual({
          requestId: 'req-1',
          ip: '1.2.3.4',
          userAgent: 'jest',
          actorId: 'user-1',
          actorRole: 'TEACHER',
        });
        expect(auditContext.getStore()?.actorId).toBe('user-1');
      },
    );
  });
});

describe('HTTP audit middleware', () => {
  let recordSpy: jest.SpiedFunction<typeof writer.recordAuditEntry>;

  beforeEach(() => {
    recordSpy = jest
      .spyOn(writer, 'recordAuditEntry')
      .mockResolvedValue(undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function app() {
    const server = express();
    server.use(express.json());
    server.use(auditContextMiddleware);
    server.get('/health', (_req, res) => {
      res.json({ ok: true });
    });
    server.post('/api/v1/things/:id', (req, res) => {
      setAuditActor('11111111-1111-4111-8111-111111111111', 'TEACHER');
      res.status(201).json({ id: req.params.id });
    });
    server.post('/api/v1/fail', (_req, res) => {
      res.locals[AUDIT_ERROR_LOCAL] = {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'name is required',
      };
      res.status(400).json({});
    });
    return server;
  }

  async function lastEntry() {
    await new Promise((resolve) => setImmediate(resolve));
    return recordSpy.mock.calls.at(-1)?.[0];
  }

  it('records method, route, status, actor and a redacted body', async () => {
    const response = await request(app())
      .post('/api/v1/things/42?token=abc&view=full')
      .set('x-request-id', 'req-abc')
      .set('user-agent', 'jest-agent')
      .send({ name: 'Maths', password: 'secret' });
    expect(response.headers['x-request-id']).toBe('req-abc');

    expect(await lastEntry()).toMatchObject({
      category: AuditCategory.HTTP,
      action: AuditAction.HTTP_REQUEST,
      outcome: AuditOutcome.SUCCESS,
      actorId: '11111111-1111-4111-8111-111111111111',
      actorRole: 'TEACHER',
      entityId: 'req-abc',
      http: {
        method: 'POST',
        path: '/api/v1/things/42',
        route: '/api/v1/things/:id',
        statusCode: 201,
        query: { view: 'full' },
        body: { name: 'Maths' },
      },
    });
  });

  it('records failures with the error the handler reported', async () => {
    await request(app()).post('/api/v1/fail').send({});
    expect(await lastEntry()).toMatchObject({
      outcome: AuditOutcome.FAILURE,
      actorId: null,
      actorRole: 'ANONYMOUS',
      error: { code: 'VALIDATION_ERROR', message: 'name is required' },
    });
  });

  it('does not record health checks', async () => {
    await request(app()).get('/health');
    await new Promise((resolve) => setImmediate(resolve));
    expect(recordSpy).not.toHaveBeenCalled();
  });
});
