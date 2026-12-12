import { validateEnvironment } from './environment';

const base = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017/test',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('validateEnvironment TRUST_PROXY', () => {
  it('defaults to no trusted proxies and accepts a hop count', () => {
    const withPort = { ...base, FRONTEND_PORT: '5173' };
    expect(validateEnvironment({ ...withPort }).TRUST_PROXY).toBe(0);
    expect(
      validateEnvironment({ ...withPort, TRUST_PROXY: '2' }).TRUST_PROXY,
    ).toBe(2);
    expect(() =>
      validateEnvironment({ ...withPort, TRUST_PROXY: 'yes' }),
    ).toThrow('TRUST_PROXY');
  });
});

describe('validateEnvironment frontend address', () => {
  it('derives the frontend URL from FRONTEND_PORT', () => {
    const env = validateEnvironment({
      ...base,
      PORT: '3000',
      FRONTEND_PORT: '5173',
    });
    expect(env.FRONTEND_URL).toBe('http://127.0.0.1:5173');
    expect(env.PORT).toBe(3000);
  });

  it('lets FRONTEND_URL override the port for deployed sites', () => {
    const env = validateEnvironment({
      ...base,
      FRONTEND_PORT: '5173',
      FRONTEND_URL: 'https://app.example.com/',
    });
    expect(env.FRONTEND_URL).toBe('https://app.example.com');
  });

  it('requires FRONTEND_PORT or FRONTEND_URL', () => {
    expect(() => validateEnvironment({ ...base })).toThrow('FRONTEND_PORT');
    expect(() =>
      validateEnvironment({ ...base, FRONTEND_PORT: '70000' }),
    ).toThrow('FRONTEND_PORT');
  });
});

describe('validateEnvironment live classes', () => {
  const withPort = { ...base, FRONTEND_PORT: '5173' };

  it('needs no STUN or TURN settings', () => {
    expect(() => validateEnvironment({ ...withPort })).not.toThrow();
  });

  it('requires a strong secret and turn: URLs when TURN is configured', () => {
    expect(() =>
      validateEnvironment({ ...withPort, TURN_URLS: 'turn:t.example.com' }),
    ).toThrow('TURN_SECRET');
    expect(() =>
      validateEnvironment({
        ...withPort,
        TURN_URLS: 'https://t.example.com',
        TURN_SECRET: 'c'.repeat(32),
      }),
    ).toThrow('TURN_URLS');
    expect(() =>
      validateEnvironment({
        ...withPort,
        TURN_URLS: 'turn:t.example.com:3478,turns:t.example.com:5349',
        TURN_SECRET: 'c'.repeat(32),
      }),
    ).not.toThrow();
  });

  it('rejects STUN URLs with the wrong scheme', () => {
    expect(() =>
      validateEnvironment({ ...withPort, STUN_URLS: 'turn:t.example.com' }),
    ).toThrow('STUN_URLS');
  });
});

describe('validateEnvironment Gmail', () => {
  const withPort = { ...base, FRONTEND_PORT: '5173' };
  const oauth = {
    GOOGLE_OAUTH_CLIENT_ID: 'id.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'secret',
    GOOGLE_OAUTH_REDIRECT_URI:
      'https://api.example/api/v1/gmail/oauth/callback',
    GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  };
  const codecraft = {
    CODECRAFT_GMAIL_ADDRESS: 'hello@codecraft.example',
    CODECRAFT_GMAIL_REFRESH_TOKEN: '1//token',
  };
  const push = {
    GMAIL_PUBSUB_TOPIC: 'projects/codecraft/topics/gmail',
    GMAIL_PUSH_AUDIENCE: 'https://api.example/api/v1/gmail/push',
    GMAIL_PUSH_SERVICE_ACCOUNT: 'push@codecraft.iam.gserviceaccount.com',
  };

  it('starts without any Gmail settings, and with a complete set', () => {
    expect(() => validateEnvironment({ ...withPort })).not.toThrow();
    expect(() =>
      validateEnvironment({ ...withPort, ...oauth, ...codecraft, ...push }),
    ).not.toThrow();
  });

  it('names what is missing from a partial group', () => {
    expect(() =>
      validateEnvironment({
        ...withPort,
        ...oauth,
        CODECRAFT_GMAIL_ADDRESS: 'a@b.co',
      }),
    ).toThrow('CODECRAFT_GMAIL_REFRESH_TOKEN');
    expect(() => validateEnvironment({ ...withPort, ...codecraft })).toThrow(
      'GOOGLE_OAUTH_CLIENT_ID',
    );
    expect(() =>
      validateEnvironment({
        ...withPort,
        ...oauth,
        GMAIL_PUBSUB_TOPIC: push.GMAIL_PUBSUB_TOPIC,
      }),
    ).toThrow('GMAIL_PUSH_AUDIENCE');
  });

  it('checks the key length, redirect URI and topic name', () => {
    expect(() =>
      validateEnvironment({
        ...withPort,
        ...oauth,
        GMAIL_TOKEN_ENCRYPTION_KEY: 'short',
      }),
    ).toThrow('32 bytes');
    expect(() =>
      validateEnvironment({
        ...withPort,
        ...oauth,
        GOOGLE_OAUTH_REDIRECT_URI: 'http://api.example/callback',
      }),
    ).toThrow('HTTPS');
    expect(() =>
      validateEnvironment({
        ...withPort,
        ...oauth,
        GOOGLE_OAUTH_REDIRECT_URI:
          'http://localhost:3000/api/v1/gmail/oauth/callback',
      }),
    ).not.toThrow();
    expect(() =>
      validateEnvironment({
        ...withPort,
        ...oauth,
        ...push,
        GMAIL_PUBSUB_TOPIC: 'gmail',
      }),
    ).toThrow('GMAIL_PUBSUB_TOPIC');
  });
});
