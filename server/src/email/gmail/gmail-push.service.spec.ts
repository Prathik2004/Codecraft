import express from 'express';
import request from 'supertest';
import * as auditWriter from '../../common/audit/audit-writer';
import { AuditLogModel, GmailMailboxModel } from '../../db/models';
import { gmailRouter } from './gmail.routes';
import {
  GmailPushService,
  parsePushBody,
  verifyPushRequest,
} from './gmail-push.service';
import * as googleApi from './google-api';

const env: Record<string, string> = {
  GOOGLE_OAUTH_CLIENT_ID: 'client-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'https://api.example/api/v1/gmail/oauth/callback',
  CODECRAFT_GMAIL_ADDRESS: 'hello@codecraft.example',
  CODECRAFT_GMAIL_REFRESH_TOKEN: 'codecraft-refresh',
  GMAIL_PUBSUB_TOPIC: 'projects/codecraft/topics/gmail',
  GMAIL_PUSH_AUDIENCE: 'https://api.example/api/v1/gmail/push',
  GMAIL_PUSH_SERVICE_ACCOUNT: 'push@codecraft.iam.gserviceaccount.com',
};
const saved = new Map(
  Object.keys(env).map((name) => [name, process.env[name]]),
);

function query<T>(result: T) {
  const chain: Record<string, jest.Mock> = {};
  for (const method of ['select', 'lean', 'limit', 'sort']) {
    chain[method] = jest.fn(() => chain);
  }
  chain.exec = jest.fn().mockResolvedValue(result);
  return chain as never;
}

function pushBody(emailAddress: string, historyId: string | number) {
  return {
    message: {
      data: Buffer.from(JSON.stringify({ emailAddress, historyId })).toString(
        'base64',
      ),
      messageId: '1',
    },
    subscription: 'projects/codecraft/subscriptions/gmail-push',
  };
}

const mailbox = {
  _id: 'mailbox-1',
  address: 'hello@codecraft.example',
  scopes: [],
  status: 'ACTIVE',
  historyId: '100',
};

describe('Gmail push notifications', () => {
  beforeEach(() => Object.assign(process.env, env));
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  describe('verifyPushRequest', () => {
    it('accepts only a Google-signed token for our audience from our push service account', async () => {
      const verify = jest.spyOn(googleApi, 'verifyGoogleIdToken');
      verify.mockResolvedValueOnce({
        email: 'push@codecraft.iam.gserviceaccount.com',
        email_verified: true,
      } as never);
      await expect(verifyPushRequest('Bearer good')).resolves.toBe(true);
      expect(verify).toHaveBeenCalledWith('good', env.GMAIL_PUSH_AUDIENCE);

      verify.mockResolvedValueOnce({
        email: 'attacker@evil.iam.gserviceaccount.com',
        email_verified: true,
      } as never);
      await expect(verifyPushRequest('Bearer other')).resolves.toBe(false);

      verify.mockRejectedValueOnce(
        new Error('Wrong recipient, payload audience != requiredAudience'),
      );
      await expect(verifyPushRequest('Bearer bad-sig')).resolves.toBe(false);

      await expect(verifyPushRequest(undefined)).resolves.toBe(false);
    });

    it('rejects everything while the webhook is not configured', async () => {
      delete process.env.GMAIL_PUBSUB_TOPIC;
      const verify = jest.spyOn(googleApi, 'verifyGoogleIdToken');
      await expect(verifyPushRequest('Bearer good')).resolves.toBe(false);
      expect(verify).not.toHaveBeenCalled();
    });
  });

  it('parses Pub/Sub bodies and ignores anything else', () => {
    expect(parsePushBody(pushBody('Hello@Codecraft.example', 12345))).toEqual({
      emailAddress: 'hello@codecraft.example',
      historyId: '12345',
    });
    expect(parsePushBody({})).toBeNull();
    expect(parsePushBody({ message: { data: 'not json' } })).toBeNull();
    expect(parsePushBody(pushBody('a@b.c', 'DROP TABLE'))).toBeNull();
  });

  describe('GmailPushService.handle', () => {
    const service = new GmailPushService();
    let audit: jest.SpiedFunction<typeof auditWriter.recordAuditEntry>;
    let cursor: jest.SpyInstance;

    beforeEach(() => {
      audit = jest.spyOn(auditWriter, 'recordAuditEntry').mockResolvedValue();
      cursor = jest
        .spyOn(GmailMailboxModel, 'updateOne')
        .mockReturnValue(query({ modifiedCount: 1 }));
      jest.spyOn(GmailMailboxModel, 'findOne').mockReturnValue(query(mailbox));
    });

    function mockInbox(
      messages: Array<{
        id: string;
        threadId: string;
        from: string;
        failed?: string;
      }>,
    ) {
      jest.spyOn(googleApi, 'listInboxHistory').mockResolvedValue({
        historyId: '150',
        history: [
          {
            messagesAdded: messages.map(({ id, threadId }) => ({
              message: { id, threadId },
            })),
          },
        ],
      });
      return jest
        .spyOn(googleApi, 'getMessageHeaders')
        .mockImplementation((_token, id) => {
          const message = messages.find((entry) => entry.id === id)!;
          return Promise.resolve({
            id,
            threadId: message.threadId,
            headers: {
              from: message.from,
              subject: 'Delivery Status Notification (Failure)',
              ...(message.failed
                ? { 'x-failed-recipients': message.failed }
                : {}),
            },
          });
        });
    }

    it('records a bounce against the email it answers, matched by Gmail thread', async () => {
      mockInbox([
        {
          id: 'b1',
          threadId: 'thread-9',
          from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
          failed: 'Nobody@Example.com',
        },
        { id: 'n1', threadId: 'thread-x', from: 'Parent <parent@example.com>' },
      ]);
      jest.spyOn(AuditLogModel, 'find').mockReturnValue(
        query([
          {
            occurredAt: new Date(),
            email: {
              provider: 'gmail',
              template: 'class-reminder',
              to: 'nobody@example.com',
              from: 'hello@codecraft.example',
              messageId: 'sent-1',
              threadId: 'thread-9',
              sentVia: 'codecraft',
            },
          },
        ]),
      );

      await expect(
        service.handle({
          emailAddress: 'hello@codecraft.example',
          historyId: '150',
        }),
      ).resolves.toEqual({ bounces: 1 });

      expect(googleApi.listInboxHistory).toHaveBeenCalledWith(
        'codecraft-refresh',
        '100',
        undefined,
      );
      expect(cursor).toHaveBeenCalledWith(
        { _id: 'mailbox-1', historyId: '100' },
        { $set: { historyId: '150' } },
      );
      expect(audit).toHaveBeenCalledTimes(1);
      expect(audit.mock.calls[0]?.[0]).toMatchObject({
        category: 'EMAIL',
        action: 'EMAIL_BOUNCE',
        outcome: 'FAILURE',
        entityId: 'sent-1',
        email: {
          template: 'class-reminder',
          to: 'nobody@example.com',
          messageId: 'sent-1',
          threadId: 'thread-9',
          bounceMessageId: 'b1',
          metadata: { matchedOriginal: true },
        },
        error: { code: 'EMAIL_BOUNCED' },
      });
    });

    it('records nothing when another server already moved the cursor', async () => {
      mockInbox([
        { id: 'b1', threadId: 't', from: 'mailer-daemon@googlemail.com' },
      ]);
      cursor.mockReturnValue(query({ modifiedCount: 0 }));
      const find = jest.spyOn(AuditLogModel, 'find');
      await expect(
        service.handle({
          emailAddress: 'hello@codecraft.example',
          historyId: '150',
        }),
      ).resolves.toEqual({ bounces: 0 });
      expect(find).not.toHaveBeenCalled();
      expect(audit).not.toHaveBeenCalled();
    });

    it('skips notifications it has already read past', async () => {
      const list = jest.spyOn(googleApi, 'listInboxHistory');
      await service.handle({
        emailAddress: 'hello@codecraft.example',
        historyId: '90',
      });
      expect(list).not.toHaveBeenCalled();
    });

    it('starts the cursor on the first notification without reading old mail', async () => {
      jest
        .spyOn(GmailMailboxModel, 'findOne')
        .mockReturnValue(query({ ...mailbox, historyId: undefined }));
      const list = jest.spyOn(googleApi, 'listInboxHistory');
      await service.handle({
        emailAddress: 'hello@codecraft.example',
        historyId: '500',
      });
      expect(list).not.toHaveBeenCalled();
      expect(cursor).toHaveBeenCalledWith(
        { _id: 'mailbox-1', historyId: { $exists: false } },
        { $set: { historyId: '500' } },
      );
    });

    it('restarts from the notification when Gmail no longer has the old history', async () => {
      jest
        .spyOn(googleApi, 'listInboxHistory')
        .mockRejectedValue(
          new googleApi.GoogleApiError('Not found', 404, 'notFound', 'gmail'),
        );
      await service.handle({
        emailAddress: 'hello@codecraft.example',
        historyId: '900',
      });
      expect(cursor).toHaveBeenCalledWith(
        { _id: 'mailbox-1', historyId: '100' },
        { $set: { historyId: '900' } },
      );
    });

    it("ignores teacher mailboxes that didn't grant the metadata scope", async () => {
      jest.spyOn(GmailMailboxModel, 'findOne').mockReturnValue(
        query({
          ...mailbox,
          address: 'rao@gmail.com',
          teacherId: 't1',
          refreshTokenCipher: 'v1.x.y.z',
          scopes: ['https://www.googleapis.com/auth/gmail.send'],
        }),
      );
      const list = jest.spyOn(googleApi, 'listInboxHistory');
      await expect(
        service.handle({ emailAddress: 'rao@gmail.com', historyId: '150' }),
      ).resolves.toEqual({ bounces: 0 });
      expect(list).not.toHaveBeenCalled();
    });
  });

  describe('routes', () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/gmail', gmailRouter);

    it('answers 401 to an unverified push and never processes it', async () => {
      const handle = jest.spyOn(GmailPushService.prototype, 'handle');
      await request(app)
        .post('/api/v1/gmail/push')
        .send(pushBody('hello@codecraft.example', 1))
        .expect(401);
      expect(handle).not.toHaveBeenCalled();
    });

    it('acknowledges a verified push with 204 even when processing fails', async () => {
      jest.spyOn(googleApi, 'verifyGoogleIdToken').mockResolvedValue({
        email: 'push@codecraft.iam.gserviceaccount.com',
        email_verified: true,
      } as never);
      jest
        .spyOn(GmailPushService.prototype, 'handle')
        .mockRejectedValue(new Error('Gmail down'));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await request(app)
        .post('/api/v1/gmail/push')
        .set('Authorization', 'Bearer token')
        .send(pushBody('hello@codecraft.example', 1))
        .expect(204);
    });

    it('sends the browser back to the teacher portal with the outcome', async () => {
      process.env.FRONTEND_URL = 'https://codecraft.example';
      const response = await request(app)
        .get('/api/v1/gmail/oauth/callback?code=abc&state=forged')
        .expect(303);
      expect(response.headers.location).toBe(
        'https://codecraft.example/teacher?gmail=expired',
      );
    });

    it('requires a signed-in teacher for status, connect and disconnect', async () => {
      await request(app).get('/api/v1/gmail/status').expect(401);
      await request(app).post('/api/v1/gmail/connect').expect(401);
      await request(app).delete('/api/v1/gmail/connection').expect(401);
    });
  });
});
