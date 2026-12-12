import {
  accessTokenFor,
  buildAuthUrl,
  GoogleApiError,
  sendRawMessage,
} from './google-api';
import { decryptToken, encryptToken, tokenEncryptionKey } from './token-crypto';

const env = [
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REDIRECT_URI',
] as const;
const saved = new Map(env.map((name) => [name, process.env[name]]));

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('google-api', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'client-id';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret';
    process.env.GOOGLE_OAUTH_REDIRECT_URI =
      'https://api.example/api/v1/gmail/oauth/callback';
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(() => {
    for (const name of env) {
      const value = saved.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('builds a consent URL that asks for offline access and pre-selects the teacher', () => {
    const url = new URL(
      buildAuthUrl({
        scopes: [
          'openid',
          'email',
          'https://www.googleapis.com/auth/gmail.send',
        ],
        state: 'signed-state',
        loginHint: 'rao@gmail.com',
      }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'client-id',
      redirect_uri: 'https://api.example/api/v1/gmail/oauth/callback',
      response_type: 'code',
      access_type: 'offline',
      login_hint: 'rao@gmail.com',
      state: 'signed-state',
      scope: 'openid email https://www.googleapis.com/auth/gmail.send',
    });
    expect(url.searchParams.get('prompt')).toContain('consent');
  });

  it('refreshes an access token once and reuses it for concurrent and later calls', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        jsonResponse(200, { access_token: 'ya29.fresh', expires_in: 3600 }),
      ),
    );
    const token = `refresh-${Date.now()}`;
    const results = await Promise.all([
      accessTokenFor(token),
      accessTokenFor(token),
    ]);
    expect(results).toEqual(['ya29.fresh', 'ya29.fresh']);
    expect(await accessTokenFor(token)).toBe('ya29.fresh');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = String(fetchMock.mock.calls[0]?.[1]?.body);
    expect(body).toContain('grant_type=refresh_token');
  });

  it('classifies a revoked refresh token as an auth failure', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, {
        error: 'invalid_grant',
        error_description: 'Token has been expired or revoked.',
      }),
    );
    const error = await accessTokenFor(`revoked-${Date.now()}`).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(GoogleApiError);
    expect(error).toMatchObject({
      status: 400,
      reason: 'invalid_grant',
      isAuthFailure: true,
      isMessageRejected: false,
    });
  });

  it('sends a base64url raw message and maps Gmail errors', async () => {
    const token = `send-${Date.now()}`;
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, { access_token: 'ya29.a', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { id: 'm1', threadId: 't1' }))
      .mockResolvedValueOnce(
        jsonResponse(403, {
          error: {
            code: 403,
            message: 'Request had insufficient authentication scopes.',
            errors: [{ reason: 'insufficientPermissions' }],
          },
        }),
      );

    await expect(
      sendRawMessage(token, Buffer.from('Subject: hi\r\n\r\n?>')),
    ).resolves.toEqual({
      id: 'm1',
      threadId: 't1',
    });
    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      raw: Buffer.from('Subject: hi\r\n\r\n?>').toString('base64url'),
    });
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer ya29.a',
    );

    await expect(sendRawMessage(token, Buffer.from('x'))).rejects.toMatchObject(
      {
        status: 403,
        reason: 'insufficientPermissions',
        isAuthFailure: true,
      },
    );
  });

  it('reports an unreachable Google as a network error, not an auth failure', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNRESET'));
    await expect(accessTokenFor(`net-${Date.now()}`)).rejects.toMatchObject({
      status: 0,
      reason: 'network',
      isAuthFailure: false,
    });
  });
});

describe('token-crypto', () => {
  const key = Buffer.alloc(32, 7);

  it('round-trips a refresh token and never stores it in the clear', () => {
    const sealed = encryptToken('1//refresh-token', key);
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('refresh-token');
    expect(decryptToken(sealed, key)).toBe('1//refresh-token');
    // A fresh IV each time.
    expect(encryptToken('1//refresh-token', key)).not.toBe(sealed);
  });

  it('refuses tampered ciphertext and the wrong key', () => {
    const sealed = encryptToken('secret', key);
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptToken(parts.join('.'), key)).toThrow();
    expect(() => decryptToken(sealed, Buffer.alloc(32, 8))).toThrow();
  });

  it('insists on a 32-byte key', () => {
    expect(() => tokenEncryptionKey('c2hvcnQ=')).toThrow(/32 bytes/);
    expect(tokenEncryptionKey(key.toString('base64'))).toHaveLength(32);
  });
});
