import { createHmac } from 'node:crypto';
import { buildIceServers, DEFAULT_STUN_URLS } from './ice-servers';

describe('buildIceServers', () => {
  const now = new Date('2026-12-12T10:00:00Z');

  it('uses free public STUN servers when nothing is configured', () => {
    expect(buildIceServers('user-1', {}, now)).toEqual([
      { urls: DEFAULT_STUN_URLS },
    ]);
  });

  it('issues temporary TURN credentials that coturn can verify', () => {
    const secret = 'a'.repeat(32);
    const servers = buildIceServers(
      'user-1',
      {
        STUN_URLS: 'stun:stun.example.com:3478',
        TURN_URLS: 'turn:turn.example.com:3478, turns:turn.example.com:5349',
        TURN_SECRET: secret,
        TURN_CREDENTIAL_TTL_SECONDS: '600',
      },
      now,
    );
    const expiry = now.getTime() / 1000 + 600;
    expect(servers).toEqual([
      { urls: ['stun:stun.example.com:3478'] },
      {
        urls: ['turn:turn.example.com:3478', 'turns:turn.example.com:5349'],
        username: `${expiry}:user-1`,
        credential: createHmac('sha1', secret)
          .update(`${expiry}:user-1`)
          .digest('base64'),
      },
    ]);
  });

  it('leaves TURN out without a secret', () => {
    expect(
      buildIceServers('user-1', { TURN_URLS: 'turn:turn.example.com' }, now),
    ).toEqual([{ urls: DEFAULT_STUN_URLS }]);
  });
});
