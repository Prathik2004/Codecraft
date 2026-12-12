import 'reflect-metadata';
import './config/load-environment';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { authRouter } from './auth/auth.routes';
import {
  AUDIT_ERROR_LOCAL,
  auditContextMiddleware,
} from './common/audit/audit-context.middleware';
import { auditErrorMessage } from './common/audit/audit-redact';
import { auditRouter } from './common/audit/audit.routes';
import { toApiErrorResponse } from './common/error-response';
import { globalApiLimiter } from './common/security/rate-limits';
import { requestGuard } from './common/security/request-guard';
import { validateEnvironment } from './config/environment';
import { enquiryRouter } from './enquiries/enquiries.routes';
import { gmailRouter } from './email/gmail/gmail.routes';
import { startGmailWatchScheduler } from './email/gmail/gmail-watch-scheduler';
import { startReminderScheduler } from './reminders/reminder-scheduler';
import { attachLiveGateway } from './live/live.gateway';
import { liveRouter } from './live/live.routes';
import { workspaceRouter } from './workspace/workspace.routes';

async function bootstrap() {
  const config = validateEnvironment(process.env);
  const frontendUrl = String(config.FRONTEND_URL);
  const port = Number(config.PORT);
  const trustProxy = Number(config.TRUST_PROXY);

  await mongoose.connect(String(config.MONGODB_URI));
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not initialized');
  const hello: unknown = await database.admin().command({ hello: 1 });
  const transactionCapable =
    typeof hello === 'object' &&
    hello !== null &&
    (('setName' in hello && typeof hello.setName === 'string') ||
      ('msg' in hello && hello.msg === 'isdbgrid'));
  if (!transactionCapable) {
    throw new Error(
      'MongoDB must run as a replica set (or sharded cluster) to support transactions',
    );
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  // This server only returns JSON, so the strictest policy fits: it never loads scripts, frames
  // or other content. The frontend's own policy is set in client/vercel.json.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      strictTransportSecurity: {
        maxAge: 63_072_000,
        includeSubDomains: true,
        preload: false,
      },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=()',
    );
    next();
  });
  app.use(
    cors({
      origin: frontendUrl,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      maxAge: 600,
    }),
  );
  app.use('/api', globalApiLimiter);
  app.use(express.json({ limit: '1mb', strict: true }));
  app.use(cookieParser());
  app.use(requestGuard);
  app.use(auditContextMiddleware);

  app.get('/health', (_request, response) => {
    response.json({
      status:
        mongoose.connection.readyState === mongoose.ConnectionStates.connected
          ? 'ok'
          : 'unavailable',
    });
  });
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/enquiries', enquiryRouter);
  app.use('/api/v1/audit', auditRouter);
  app.use('/api/v1/gmail', gmailRouter);
  app.use('/api/v1/live', liveRouter);
  app.use('/api/v1', workspaceRouter);

  app.use((_request, response) => {
    response.status(404).json({
      statusCode: 404,
      message: 'The requested endpoint was not found.',
      code: 'ROUTE_NOT_FOUND',
    });
  });
  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    void _next;
    const result = toApiErrorResponse(error);
    if (result.statusCode === 500) console.error('Unhandled API error', error);
    response.locals[AUDIT_ERROR_LOCAL] = {
      statusCode: result.statusCode,
      code: result.code,
      message:
        result.statusCode === 500
          ? (auditErrorMessage(error) ?? result.message)
          : result.message,
    };
    response.status(result.statusCode).json(result);
  };
  app.use(errorHandler);

  const server = app.listen(port, () => {
    console.info(`Tutoring API listening on port ${port}`);
  });
  // Drop clients that send headers or bodies very slowly (slowloris-style attacks), and cap how many
  // requests one kept-alive connection can make. Uploads are limited to 25 MB, so two minutes is ample.
  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 1_000;
  const reminders = startReminderScheduler();
  const gmailWatches = startGmailWatchScheduler();
  // Live classes: WebRTC signaling over Socket.IO on the same port (path /socket.io).
  const liveGateway = attachLiveGateway(server, {
    corsOrigin: frontendUrl,
    trustProxy,
  });
  const shutdown = async () => {
    reminders.stop();
    gmailWatches.stop();
    await liveGateway.close();
    server.close();
    await mongoose.disconnect();
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

void bootstrap().catch(async (error: unknown) => {
  console.error('Failed to start tutoring API', error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
