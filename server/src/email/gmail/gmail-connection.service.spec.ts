import jwt from 'jsonwebtoken';
import { URL } from 'node:url';
import * as auditWriter from '../../common/audit/audit-writer';
import { GmailMailboxModel, UserModel } from '../../db/models';
import { GmailConnectionService } from './gmail-connection.service';
import { GmailMailboxStatus } from './gmail-mailbox.schema';
import * as googleApi from './google-api';
import { decryptToken } from './token-crypto';

const SEND = 'https://www.googleapis.com/auth/gmail.send';
const METADATA = 'https://www.googleapis.com/auth/gmail.metadata';
const env: Record<string, string> = {
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  GOOGLE_OAUTH_CLIENT_ID: 'client-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'https://api.example/api/v1/gmail/oauth/callback',
  GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
};
const pushEnv: Record<string, string> = {
  GMAIL_PUBSUB_TOPIC: 'projects/codecraft/topics/gmail',
  GMAIL_PUSH_AUDIENCE: 'https://api.example/api/v1/gmail/push',
  GMAIL_PUSH_SERVICE_ACCOUNT: 'push@codecraft.iam.gserviceaccount.com',
};
const touched = [
  ...Object.keys(env),
  ...Object.keys(pushEnv),
  'GMAIL_WATCH_TEACHER_INBOXES',
  'CODECRAFT_GMAIL_ADDRESS',
];
const saved = new Map(touched.map((name) => [name, process.env[name]]));

function query<T>(result: T) {
  const chain: Record<string, jest.Mock> = {};
  for (const method of ['select', 'lean', 'limit', 'sort']) {
    chain[method] = jest.fn(() => chain);
  }
  chain.exec = jest.fn().mockResolvedValue(result);
  return chain as never;
}

const teacherUser = {
  _id: 'teacher-1',
  email: 'rao@gmail.com',
  role: 'TEACHER',
  isActive: true,
};

describe('GmailConnectionService', () => {
  const service = new GmailConnectionService();
  let audit: jest.SpiedFunction<typeof auditWriter.recordAuditEntry>;
  let exchange: jest.SpiedFunction<typeof googleApi.exchangeCode>;
  let verify: jest.SpiedFunction<typeof googleApi.verifyOAuthIdToken>;
  let revoke: jest.SpiedFunction<typeof googleApi.revokeToken>;
  let upsert: jest.SpyInstance;

  const state = (sub = 'teacher-1', options: jwt.SignOptions = {}) =>
    jwt.sign({ nonce: 'n' }, env.JWT_ACCESS_SECRET, {
      subject: sub,
      audience: 'gmail-connect',
      expiresIn: '10m',
      ...options,
    });

  beforeEach(() => {
    for (const name of touched) delete process.env[name];
    Object.assign(process.env, env);
    audit = jest.spyOn(auditWriter, 'recordAuditEntry').mockResolvedValue();
    exchange = jest.spyOn(googleApi, 'exchangeCode').mockResolvedValue({
      accessToken: 'ya29.access',
      refreshToken: '1//teacher-refresh',
      expiresInSeconds: 3600,
      scopes: ['openid', 'email', SEND],
      idToken: 'id-token',
    });
    verify = jest
      .spyOn(googleApi, 'verifyOAuthIdToken')
      .mockResolvedValue({
        email: 'Rao@gmail.com',
        email_verified: true,
      } as never);
    revoke = jest.spyOn(googleApi, 'revokeToken').mockResolvedValue();
    jest.spyOn(UserModel, 'findById').mockReturnValue(query(teacherUser));
    jest.spyOn(GmailMailboxModel, 'updateMany').mockReturnValue(query({}));
    jest
      .spyOn(GmailMailboxModel, 'updateOne')
      .mockReturnValue(query({ modifiedCount: 1 }));
    upsert = jest
      .spyOn(GmailMailboxModel, 'findOneAndUpdate')
      .mockReturnValue(query({}));
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(() => {
    for (const name of touched) {
      const value = saved.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  describe('createConnectUrl', () => {
    it("pins Google's account chooser to the teacher's login email and signs the state", () => {
      const url = new URL(
        service.createConnectUrl({ id: 'teacher-1', email: 'rao@gmail.com' }),
      );
      expect(url.searchParams.get('login_hint')).toBe('rao@gmail.com');
      expect(url.searchParams.get('scope')).toBe(`openid email ${SEND}`);
      const claims = jwt.verify(
        url.searchParams.get('state') ?? '',
        env.JWT_ACCESS_SECRET,
        {
          audience: 'gmail-connect',
        },
      );
      expect(claims).toMatchObject({ sub: 'teacher-1' });
    });

    it('asks for the metadata scope only when teacher inbox watching is on', () => {
      Object.assign(process.env, pushEnv, {
        GMAIL_WATCH_TEACHER_INBOXES: 'true',
      });
      const url = new URL(
        service.createConnectUrl({ id: 't', email: 'a@gmail.com' }),
      );
      expect(url.searchParams.get('scope')).toContain(METADATA);
    });

    it('refuses when Google OAuth is not configured', () => {
      delete process.env.GOOGLE_OAUTH_CLIENT_ID;
      expect(() =>
        service.createConnectUrl({ id: 't', email: 'a@gmail.com' }),
      ).toThrow(/not set up/);
    });
  });

  describe('completeConnect', () => {
    it('stores the encrypted refresh token when the Google account matches the login email', async () => {
      await expect(
        service.completeConnect({ code: 'code', state: state() }),
      ).resolves.toBe('connected');
      const [filter, update] = upsert.mock.calls[0] as [
        Record<string, unknown>,
        { $set: Record<string, unknown> },
      ];
      expect(filter).toEqual({ address: 'rao@gmail.com' });
      expect(update.$set).toMatchObject({
        teacherId: 'teacher-1',
        status: GmailMailboxStatus.ACTIVE,
        scopes: ['openid', 'email', SEND],
      });
      const sealed = update.$set.refreshTokenCipher as string;
      expect(sealed).not.toContain('teacher-refresh');
      expect(decryptToken(sealed)).toBe('1//teacher-refresh');
      expect(revoke).not.toHaveBeenCalled();
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'GMAIL_CONNECT',
          outcome: 'SUCCESS',
        }),
      );
    });

    it('rejects a different Google account, revokes its token and stores nothing', async () => {
      verify.mockResolvedValue({
        email: 'someone.else@gmail.com',
        email_verified: true,
      } as never);
      await expect(
        service.completeConnect({ code: 'code', state: state() }),
      ).resolves.toBe('mismatch');
      expect(revoke).toHaveBeenCalledWith('1//teacher-refresh');
      expect(upsert).not.toHaveBeenCalled();
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'GMAIL_CONNECT',
          outcome: 'FAILURE',
          error: { code: 'ACCOUNT_MISMATCH' },
          auth: expect.objectContaining({
            metadata: { googleAccount: 'someone.else@gmail.com' },
          }),
        }),
      );
    });

    it('treats an unverified Google email as a mismatch', async () => {
      verify.mockResolvedValue({
        email: 'rao@gmail.com',
        email_verified: false,
      } as never);
      await expect(
        service.completeConnect({ code: 'c', state: state() }),
      ).resolves.toBe('mismatch');
      expect(upsert).not.toHaveBeenCalled();
    });

    it('refuses a consent where the send permission was unticked', async () => {
      exchange.mockResolvedValue({
        accessToken: 'ya29.a',
        refreshToken: '1//r',
        expiresInSeconds: 3600,
        scopes: ['openid', 'email'],
        idToken: 'id',
      });
      await expect(
        service.completeConnect({ code: 'c', state: state() }),
      ).resolves.toBe('missing_scope');
      expect(revoke).toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    });

    it('rejects a forged or expired state before talking to Google', async () => {
      const forged = jwt.sign({}, 'b'.repeat(40), {
        subject: 'teacher-1',
        audience: 'gmail-connect',
      });
      const expired = state('teacher-1', { expiresIn: -10 });
      const accessToken = jwt.sign({ type: 'access' }, env.JWT_ACCESS_SECRET, {
        subject: 'teacher-1',
      });
      for (const value of [forged, expired, accessToken, undefined]) {
        await expect(
          service.completeConnect({ code: 'c', state: value }),
        ).resolves.toBe('expired');
      }
      expect(exchange).not.toHaveBeenCalled();
    });

    it('reports a declined consent screen', async () => {
      await expect(
        service.completeConnect({ error: 'access_denied', state: state() }),
      ).resolves.toBe('denied');
      expect(exchange).not.toHaveBeenCalled();
    });

    it('starts a bounce watch when the metadata scope was granted', async () => {
      Object.assign(process.env, pushEnv);
      exchange.mockResolvedValue({
        accessToken: 'ya29.a',
        refreshToken: '1//r',
        expiresInSeconds: 3600,
        scopes: ['openid', 'email', SEND, METADATA],
        idToken: 'id',
      });
      const watch = jest
        .spyOn(googleApi, 'watchInbox')
        .mockResolvedValue({
          historyId: '100',
          expiration: String(Date.now() + 7 * 864e5),
        });
      await expect(
        service.completeConnect({ code: 'c', state: state() }),
      ).resolves.toBe('connected');
      expect(watch).toHaveBeenCalledWith('1//r', pushEnv.GMAIL_PUBSUB_TOPIC);
    });
  });

  describe('markNeedsReconnect', () => {
    it('flags an active mailbox once and audits it', async () => {
      const update = jest
        .spyOn(GmailMailboxModel, 'updateOne')
        .mockReturnValueOnce(query({ modifiedCount: 1 }))
        .mockReturnValueOnce(query({ modifiedCount: 0 }));
      const error = new googleApi.GoogleApiError(
        'revoked',
        400,
        'invalid_grant',
        'oauth',
      );
      await service.markNeedsReconnect('teacher-1', error);
      await service.markNeedsReconnect('teacher-1', error);
      expect(update.mock.calls[0]?.[0]).toEqual({
        teacherId: 'teacher-1',
        status: GmailMailboxStatus.ACTIVE,
      });
      expect(audit).toHaveBeenCalledTimes(1);
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'GMAIL_RECONNECT_REQUIRED' }),
      );
    });
  });

  describe('getStatus', () => {
    it('reports not connected, connected and needs-reconnect states', async () => {
      const findOne = jest.spyOn(GmailMailboxModel, 'findOne');
      findOne.mockReturnValueOnce(query(null));
      await expect(service.getStatus('teacher-1')).resolves.toEqual({
        available: true,
        status: 'NOT_CONNECTED',
        bounceTracking: false,
      });
      findOne.mockReturnValueOnce(
        query({
          address: 'rao@gmail.com',
          status: GmailMailboxStatus.NEEDS_RECONNECT,
          scopes: [SEND],
          connectedAt: new Date('2026-12-01T00:00:00Z'),
          lastError: { message: 'Google stopped accepting access' },
        }),
      );
      await expect(service.getStatus('teacher-1')).resolves.toMatchObject({
        status: 'NEEDS_RECONNECT',
        address: 'rao@gmail.com',
        lastError: 'Google stopped accepting access',
      });
    });
  });
});
