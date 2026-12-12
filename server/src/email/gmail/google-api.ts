import { createHash } from 'node:crypto';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { googleOAuthConfig, type GoogleOAuthConfig } from './gmail-config';

/**
 * Thin wrappers over Google's OAuth and Gmail REST endpoints, using Node's built-in fetch. The
 * `googleapis` package would add tens of megabytes for the five calls made here.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GMAIL_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const REQUEST_TIMEOUT_MS = 15_000;

export class GoogleApiError extends Error {
  constructor(
    message: string,
    /** HTTP status, or 0 when Google could not be reached. */
    public readonly status: number,
    /** Google's machine-readable reason, e.g. `invalid_grant` or `insufficientPermissions`. */
    public readonly reason: string | undefined,
    public readonly source: 'oauth' | 'gmail',
  ) {
    super(message);
    this.name = 'GoogleApiError';
  }

  /** The mailbox owner revoked access, changed password, or never granted the scope we need. */
  get isAuthFailure(): boolean {
    if (this.source === 'oauth') {
      return (
        this.reason === 'invalid_grant' || this.reason === 'unauthorized_client'
      );
    }
    return (
      this.status === 401 ||
      (this.status === 403 &&
        ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'].includes(
          this.reason ?? '',
        ))
    );
  }

  /** Gmail rejected the message itself (bad address, too large), so another sender would fail too. */
  get isMessageRejected(): boolean {
    return this.source === 'gmail' && this.status === 400;
  }
}

function requireConfig(): GoogleOAuthConfig {
  const config = googleOAuthConfig();
  if (!config) {
    throw new GoogleApiError(
      'Google OAuth is not configured.',
      0,
      'not_configured',
      'oauth',
    );
  }
  return config;
}

async function callGoogle<T>(
  source: 'oauth' | 'gmail',
  url: string,
  init: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new GoogleApiError(
      `Google could not be reached: ${error instanceof Error ? error.message : String(error)}`,
      0,
      'network',
      source,
    );
  }
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const failure = body as
      | {
          error?:
            | string
            | {
                message?: string;
                status?: string;
                errors?: Array<{ reason?: string }>;
              };
          error_description?: string;
        }
      | undefined;
    const error = failure?.error;
    const reason =
      typeof error === 'string'
        ? error
        : (error?.errors?.[0]?.reason ?? error?.status);
    const message =
      typeof error === 'string'
        ? (failure?.error_description ?? error)
        : (error?.message ?? response.statusText);
    throw new GoogleApiError(
      String(message).slice(0, 500),
      response.status,
      reason,
      source,
    );
  }
  return body as T;
}

function form(values: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(values).toString(),
  };
}

// ---------------------------------------------------------------- OAuth

export function buildAuthUrl(options: {
  scopes: string[];
  state: string;
  loginHint: string;
  redirectUri?: string;
}): string {
  const config = requireConfig();
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: options.redirectUri ?? config.redirectUri,
    response_type: 'code',
    scope: options.scopes.join(' '),
    access_type: 'offline',
    // Always show consent so Google returns a refresh token, even on a reconnect.
    prompt: 'consent select_account',
    login_hint: options.loginHint,
    include_granted_scopes: 'false',
    state: options.state,
  }).toString();
  return url.toString();
}

export interface CodeExchange {
  refreshToken?: string;
  accessToken: string;
  expiresInSeconds: number;
  scopes: string[];
  idToken?: string;
}

export async function exchangeCode(
  code: string,
  redirectUri?: string,
): Promise<CodeExchange> {
  const config = requireConfig();
  const body = await callGoogle<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
    id_token?: string;
  }>(
    'oauth',
    TOKEN_URL,
    form({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri ?? config.redirectUri,
      grant_type: 'authorization_code',
    }),
  );
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresInSeconds: body.expires_in,
    scopes: (body.scope ?? '').split(/\s+/).filter(Boolean),
    idToken: body.id_token,
  };
}

const accessTokens = new Map<string, { token: string; expiresAt: number }>();
const pendingRefreshes = new Map<string, Promise<string>>();

/**
 * Returns a valid access token for a refresh token, refreshing at most once at a time per token and
 * reusing it until a minute before it expires. Keys are hashes, so the cache holds no refresh token.
 */
export async function accessTokenFor(refreshToken: string): Promise<string> {
  const key = createHash('sha256').update(refreshToken).digest('base64url');
  const cached = accessTokens.get(key);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const pending = pendingRefreshes.get(key);
  if (pending) return pending;

  const refresh = (async () => {
    const config = requireConfig();
    const body = await callGoogle<{ access_token: string; expires_in: number }>(
      'oauth',
      TOKEN_URL,
      form({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    );
    accessTokens.set(key, {
      token: body.access_token,
      expiresAt: Date.now() + body.expires_in * 1_000,
    });
    return body.access_token;
  })();
  pendingRefreshes.set(key, refresh);
  try {
    return await refresh;
  } catch (error) {
    accessTokens.delete(key);
    throw error;
  } finally {
    pendingRefreshes.delete(key);
  }
}

/** Forgets a cached access token, e.g. after Gmail answered 401 for it. */
export function forgetAccessToken(refreshToken: string): void {
  accessTokens.delete(
    createHash('sha256').update(refreshToken).digest('base64url'),
  );
}

/** Revokes a refresh (or access) token at Google. Best effort: a token already revoked is fine. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await callGoogle('oauth', REVOKE_URL, form({ token }));
  } catch (error) {
    if (!(error instanceof GoogleApiError) || error.status !== 400) throw error;
  }
}

const verifier = new OAuth2Client();

/** Verifies a Google-signed ID token (signature, issuer, expiry, audience) and returns its claims. */
export async function verifyGoogleIdToken(
  idToken: string,
  audience: string,
): Promise<TokenPayload> {
  const ticket = await verifier.verifyIdToken({ idToken, audience });
  const payload = ticket.getPayload();
  if (!payload) throw new Error('ID token has no payload');
  return payload;
}

/** Verifies the ID token returned with an authorization code, for the configured OAuth client. */
export function verifyOAuthIdToken(idToken: string): Promise<TokenPayload> {
  return verifyGoogleIdToken(idToken, requireConfig().clientId);
}

// ---------------------------------------------------------------- Gmail

async function gmail<T>(
  refreshToken: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = await accessTokenFor(refreshToken);
  try {
    return await callGoogle<T>('gmail', `${GMAIL_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch (error) {
    if (error instanceof GoogleApiError && error.status === 401) {
      forgetAccessToken(refreshToken);
    }
    throw error;
  }
}

export interface GmailSendResult {
  id: string;
  threadId: string;
}

/** Sends a complete RFC 5322 message (as built by Nodemailer) from the token owner's mailbox. */
export function sendRawMessage(
  refreshToken: string,
  raw: Buffer,
): Promise<GmailSendResult> {
  return gmail<GmailSendResult>(refreshToken, '/messages/send', {
    method: 'POST',
    body: JSON.stringify({ raw: raw.toString('base64url') }),
  });
}

/** Starts (or renews) push notifications for new inbox mail. Watches last 7 days. */
export function watchInbox(
  refreshToken: string,
  topicName: string,
): Promise<{ historyId: string; expiration: string }> {
  return gmail(refreshToken, '/watch', {
    method: 'POST',
    body: JSON.stringify({
      topicName,
      labelIds: ['INBOX'],
      labelFilterBehavior: 'INCLUDE',
    }),
  });
}

export async function stopWatch(refreshToken: string): Promise<void> {
  await gmail(refreshToken, '/stop', { method: 'POST' });
}

export interface HistoryPage {
  historyId: string;
  nextPageToken?: string;
  history?: Array<{
    messagesAdded?: Array<{
      message: { id: string; threadId: string; labelIds?: string[] };
    }>;
  }>;
}

export function listInboxHistory(
  refreshToken: string,
  startHistoryId: string,
  pageToken?: string,
): Promise<HistoryPage> {
  const query = new URLSearchParams({
    startHistoryId,
    historyTypes: 'messageAdded',
    labelId: 'INBOX',
    maxResults: '100',
    ...(pageToken ? { pageToken } : {}),
  });
  return gmail(refreshToken, `/history?${query.toString()}`);
}

export interface MessageMetadata {
  id: string;
  threadId: string;
  headers: Record<string, string>;
}

/** Reads only the named headers of one message (the metadata scope allows nothing more). */
export async function getMessageHeaders(
  refreshToken: string,
  messageId: string,
  names: string[],
): Promise<MessageMetadata> {
  const query = new URLSearchParams({ format: 'metadata' });
  for (const name of names) query.append('metadataHeaders', name);
  const body = await gmail<{
    id: string;
    threadId: string;
    payload?: { headers?: Array<{ name: string; value: string }> };
  }>(refreshToken, `/messages/${encodeURIComponent(messageId)}?${query}`);
  const headers: Record<string, string> = {};
  for (const header of body.payload?.headers ?? []) {
    headers[header.name.toLowerCase()] = header.value;
  }
  return { id: body.id, threadId: body.threadId, headers };
}
