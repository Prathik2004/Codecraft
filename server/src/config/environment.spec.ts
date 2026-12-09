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
    expect(validateEnvironment({ ...withPort, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(() => validateEnvironment({ ...withPort, TRUST_PROXY: 'yes' })).toThrow('TRUST_PROXY');
  });
});

describe('validateEnvironment frontend address', () => {
  it('derives the frontend URL from FRONTEND_PORT', () => {
    const env = validateEnvironment({ ...base, PORT: '3000', FRONTEND_PORT: '5173' });
    expect(env.FRONTEND_URL).toBe('http://127.0.0.1:5173');
    expect(env.PORT).toBe(3000);
  });

  it('lets FRONTEND_URL override the port for deployed sites', () => {
    const env = validateEnvironment({ ...base, FRONTEND_PORT: '5173', FRONTEND_URL: 'https://app.example.com/' });
    expect(env.FRONTEND_URL).toBe('https://app.example.com');
  });

  it('requires FRONTEND_PORT or FRONTEND_URL', () => {
    expect(() => validateEnvironment({ ...base })).toThrow('FRONTEND_PORT');
    expect(() => validateEnvironment({ ...base, FRONTEND_PORT: '70000' })).toThrow('FRONTEND_PORT');
  });
});
