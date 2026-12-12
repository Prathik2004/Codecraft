import { Router, type RequestHandler } from 'express';
import { authenticate, requireRoles } from '../../auth/auth.middleware';
import { asyncHandler } from '../../common/async-handler';
import { accountWriteLimiter } from '../../common/security/rate-limits';
import { UserRole } from '../../users/schemas/user.schema';
import { gmailConnections } from './gmail-connection.service';
import {
  gmailPush,
  logPushFailure,
  parsePushBody,
  verifyPushRequest,
} from './gmail-push.service';

export const GMAIL_OAUTH_CALLBACK_PATH = '/api/v1/gmail/oauth/callback';

export const gmailRouter = Router();
const teacher: RequestHandler[] = [
  authenticate,
  accountWriteLimiter,
  requireRoles(UserRole.TEACHER),
];

/** Whether the signed-in teacher has connected Gmail, and whether it still works. */
gmailRouter.get(
  '/status',
  teacher,
  asyncHandler(async (request, response) => {
    response.json(await gmailConnections.getStatus(request.user!.id));
  }),
);

/** Returns the Google consent URL; the browser navigates there. */
const connect: RequestHandler = (request, response) => {
  const user = request.user;
  if (!user) throw new Error('authenticate must run first');
  response.json({ url: gmailConnections.createConnectUrl(user) });
};
gmailRouter.post('/connect', teacher, connect);

gmailRouter.delete(
  '/connection',
  teacher,
  asyncHandler(async (request, response) => {
    response.json(await gmailConnections.disconnect(request.user!.id));
  }),
);

/**
 * Google redirects here after consent. It carries no session, so the signed `state` names the
 * teacher. Always ends on the teacher portal with `?gmail=<result>`.
 */
gmailRouter.get(
  '/oauth/callback',
  asyncHandler(async (request, response) => {
    let result: string;
    try {
      result = await gmailConnections.completeConnect(request.query);
    } catch (error) {
      console.error('Gmail connect failed', error);
      result = 'failed';
    }
    const target = new URL('/teacher', process.env.FRONTEND_URL);
    target.searchParams.set('gmail', result);
    response.redirect(303, target.toString());
  }),
);

/**
 * Gmail push notifications, delivered by a Pub/Sub push subscription with OIDC authentication.
 * Any verified request is acknowledged (204): processing is cursor-based, so a notification that
 * fails here is caught up by the next one, and Pub/Sub need not retry it.
 */
gmailRouter.post(
  '/push',
  asyncHandler(async (request, response) => {
    if (!(await verifyPushRequest(request.header('authorization')))) {
      response.status(401).json({
        statusCode: 401,
        message: 'Push request could not be verified.',
        code: 'UNAUTHORIZED',
      });
      return;
    }
    const notification = parsePushBody(request.body);
    if (notification) {
      await gmailPush.handle(notification).catch(logPushFailure);
    }
    response.status(204).end();
  }),
);
