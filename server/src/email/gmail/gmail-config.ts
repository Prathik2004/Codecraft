/**
 * Everything the Gmail integration reads from the environment, in one place. Values are read on
 * each call (not cached at import time) so tests and `pm2 restart --update-env` see changes.
 */

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
/** Restricted scope. Only needed to watch a mailbox for bounces (users.watch + history.list). */
export const GMAIL_METADATA_SCOPE =
  'https://www.googleapis.com/auth/gmail.metadata';
const IDENTITY_SCOPES = ['openid', 'email'];

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** The OAuth client that the Codecraft Google Cloud project owns. `null` when not configured. */
export function googleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = env('GOOGLE_OAUTH_CLIENT_ID');
  const clientSecret = env('GOOGLE_OAUTH_CLIENT_SECRET');
  const redirectUri = env('GOOGLE_OAUTH_REDIRECT_URI');
  if (!clientId || !clientSecret || !redirectUri) return null;
  return { clientId, clientSecret, redirectUri };
}

export interface CodecraftMailboxConfig {
  address: string;
  refreshToken: string;
  fromName: string;
}

/** The shared Codecraft Gmail account used for system emails and as the fallback sender. */
export function codecraftMailboxConfig(): CodecraftMailboxConfig | null {
  const address = env('CODECRAFT_GMAIL_ADDRESS')?.toLowerCase();
  const refreshToken = env('CODECRAFT_GMAIL_REFRESH_TOKEN');
  if (!address || !refreshToken || !googleOAuthConfig()) return null;
  return {
    address,
    refreshToken,
    fromName: env('CODECRAFT_GMAIL_FROM_NAME') ?? 'Codecraft Learning',
  };
}

export interface GmailPushConfig {
  topicName: string;
  audience: string;
  serviceAccountEmail: string;
  /** Whether teachers are asked for the restricted metadata scope so their mailbox can be watched too. */
  watchTeachers: boolean;
}

/** Bounce tracking through Gmail push notifications. `null` turns the webhook off. */
export function gmailPushConfig(): GmailPushConfig | null {
  const topicName = env('GMAIL_PUBSUB_TOPIC');
  const audience = env('GMAIL_PUSH_AUDIENCE');
  const serviceAccountEmail = env('GMAIL_PUSH_SERVICE_ACCOUNT')?.toLowerCase();
  if (!topicName || !audience || !serviceAccountEmail) return null;
  return {
    topicName,
    audience,
    serviceAccountEmail,
    watchTeachers: env('GMAIL_WATCH_TEACHER_INBOXES')?.toLowerCase() === 'true',
  };
}

/** Scopes requested when a teacher clicks "Connect Gmail". */
export function teacherScopes(): string[] {
  const push = gmailPushConfig();
  return [
    ...IDENTITY_SCOPES,
    GMAIL_SEND_SCOPE,
    ...(push?.watchTeachers ? [GMAIL_METADATA_SCOPE] : []),
  ];
}

/** Scopes for the Codecraft account's refresh token (see `npm run gmail:authorize`). */
export function codecraftScopes(): string[] {
  return [
    ...IDENTITY_SCOPES,
    GMAIL_SEND_SCOPE,
    ...(gmailPushConfig() ? [GMAIL_METADATA_SCOPE] : []),
  ];
}
