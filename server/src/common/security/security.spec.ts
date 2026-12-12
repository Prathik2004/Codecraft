import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { toApiErrorResponse } from '../error-response';
import { requireTrustedOrigin } from './origin-check';
import { createRateLimiter } from './rate-limits';
import {
  escapeRegex,
  findUnsafeKey,
  requestGuard,
  safeSearchPattern,
} from './request-guard';

const errorHandler: ErrorRequestHandler = (
  error,
  _request,
  response,
  _next,
) => {
  void _next;
  const result = toApiErrorResponse(error);
  response.status(result.statusCode).json(result);
};

function guardedApp() {
  const app = express();
  app.use(express.json());
  app.use(requestGuard);
  app.post('/echo', (req, res) => res.json({ ok: true, body: req.body }));
  app.get('/echo', (req, res) => res.json({ ok: true, query: req.query }));
  app.use(errorHandler);
  return app;
}

describe('requestGuard', () => {
  it.each([
    [{ email: { $ne: null }, password: 'x' }],
    [{ email: 'a@b.co', password: { $gt: '' } }],
    [{ $where: 'sleep(1000)' }],
    [{ filter: { name: { $regex: '(a+)+$' } } }],
    [{ 'profile.role': 'ADMIN' }],
    [{ items: [{ ok: 1 }, { $expr: {} }] }],
  ])('rejects operator or dotted keys in the body: %j', async (body) => {
    const response = await request(guardedApp()).post('/echo').send(body);
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  it('rejects prototype pollution keys in raw JSON', async () => {
    const response = await request(guardedApp())
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{"__proto__":{"isAdmin":true}}');
    expect(response.status).toBe(400);
  });

  it('rejects null bytes in values', async () => {
    const response = await request(guardedApp())
      .post('/echo')
      .send({ name: 'abc\u0000def' });
    expect(response.status).toBe(400);
  });

  it('rejects very deep nesting', async () => {
    let body: Record<string, unknown> = { leaf: 1 };
    for (let index = 0; index < 20; index += 1) body = { next: body };
    const response = await request(guardedApp()).post('/echo').send(body);
    expect(response.status).toBe(400);
  });

  it('lets ordinary requests through, including text that mentions operators', async () => {
    const body = {
      email: 'parent@example.com',
      notes: 'Price is $5. Use {"$gt": 1} in the lesson.',
      answers: [{ questionId: 'q1', selected: 2 }],
    };
    const response = await request(guardedApp()).post('/echo').send(body);
    expect(response.status).toBe(200);
    expect(response.body.body).toEqual(body);
  });

  it('keeps bracket syntax in query strings flat and harmless', async () => {
    const response = await request(guardedApp()).get(
      '/echo?childId[$ne]=x&limit=5',
    );
    expect(response.status).toBe(200);
    expect(typeof response.body.query['childId[$ne]']).toBe('string');
  });

  it('findUnsafeKey returns nothing for plain data', () => {
    expect(findUnsafeKey({ a: [1, 'two', { b: null }] })).toBeUndefined();
  });
});

describe('search helpers', () => {
  it('escapes regex metacharacters so input matches literally', () => {
    const pattern = safeSearchPattern('(a+)+$ .*');
    expect(pattern.test('x (a+)+$ .* y')).toBe(true);
    expect(pattern.test('aaaa')).toBe(false);
    expect(escapeRegex('a.b')).toBe('a\\.b');
  });

  it('rejects non-string search input and caps its length', () => {
    expect(() => safeSearchPattern({ $ne: 1 })).toThrow();
    expect(safeSearchPattern('x'.repeat(500)).source).toHaveLength(100);
  });
});

describe('requireTrustedOrigin', () => {
  const app = express();
  app.post(
    '/refresh',
    requireTrustedOrigin(() => 'https://app.example.com'),
    (_req, res) => res.json({ ok: true }),
  );
  app.use(errorHandler);

  it('allows the frontend origin', async () => {
    const response = await request(app)
      .post('/refresh')
      .set('Origin', 'https://app.example.com');
    expect(response.status).toBe(200);
  });

  it('blocks other origins and cross-site fetches', async () => {
    expect(
      (
        await request(app)
          .post('/refresh')
          .set('Origin', 'https://evil.example')
      ).status,
    ).toBe(403);
    expect(
      (await request(app).post('/refresh').set('Sec-Fetch-Site', 'cross-site'))
        .status,
    ).toBe(403);
  });

  it('allows requests without browser origin headers', async () => {
    expect((await request(app).post('/refresh')).status).toBe(200);
  });
});

describe('createRateLimiter', () => {
  it('limits one email across different IPs and answers with JSON', async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.post(
      '/login',
      createRateLimiter({
        windowMs: 60_000,
        limit: 2,
        keyBy: 'email',
        message: 'Slow down.',
      }),
      (_req, res) => res.json({ ok: true }),
    );
    const attempt = (ip: string, email: string) =>
      request(app)
        .post('/login')
        .set('X-Forwarded-For', ip)
        .send({ email, password: 'x' });

    expect((await attempt('1.1.1.1', 'Victim@Example.com')).status).toBe(200);
    expect((await attempt('2.2.2.2', 'victim@example.com')).status).toBe(200);
    const blocked = await attempt('3.3.3.3', 'victim@example.com ');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      statusCode: 429,
      message: 'Slow down.',
      code: 'RATE_LIMIT_EXCEEDED',
    });
    expect((await attempt('3.3.3.3', 'someone-else@example.com')).status).toBe(
      200,
    );
  });

  it('limits per IP by default', async () => {
    const app = express();
    app.get(
      '/x',
      createRateLimiter({ windowMs: 60_000, limit: 1, message: 'No.' }),
      (_req, res) => res.json({ ok: true }),
    );
    expect((await request(app).get('/x')).status).toBe(200);
    expect((await request(app).get('/x')).status).toBe(429);
  });
});
