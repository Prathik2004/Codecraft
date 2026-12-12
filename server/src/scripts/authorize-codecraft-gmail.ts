/**
 * One-off: gets the refresh token for the shared Codecraft Gmail account, for
 * CODECRAFT_GMAIL_REFRESH_TOKEN. Run it on your own computer (it opens a local callback):
 *
 *   npm run gmail:authorize
 *
 * Needs GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and CODECRAFT_GMAIL_ADDRESS in server/.env,
 * and http://localhost:53682/oauth2callback listed as an authorized redirect URI on the OAuth client.
 * Set GMAIL_PUBSUB_TOPIC first if you want bounce tracking, so the token includes that scope.
 */
import '../config/load-environment';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { codecraftScopes } from '../email/gmail/gmail-config';
import {
  buildAuthUrl,
  exchangeCode,
  verifyOAuthIdToken,
} from '../email/gmail/google-api';

const PORT = 53682;
const REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;

async function main() {
  const address = process.env.CODECRAFT_GMAIL_ADDRESS?.trim().toLowerCase();
  if (
    !process.env.GOOGLE_OAUTH_CLIENT_ID ||
    !process.env.GOOGLE_OAUTH_CLIENT_SECRET ||
    !address
  ) {
    throw new Error(
      'Set GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and CODECRAFT_GMAIL_ADDRESS in server/.env first.',
    );
  }
  // buildAuthUrl needs a redirect URI in the environment even though this script passes its own.
  process.env.GOOGLE_OAUTH_REDIRECT_URI ||= REDIRECT_URI;
  const state = randomBytes(16).toString('base64url');
  const url = buildAuthUrl({
    scopes: codecraftScopes(),
    state,
    loginHint: address,
    redirectUri: REDIRECT_URI,
  });

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((request, response) => {
      const query = new URL(request.url ?? '/', REDIRECT_URI).searchParams;
      if (!request.url?.startsWith('/oauth2callback')) {
        response.writeHead(404).end();
        return;
      }
      const ok = query.get('state') === state && query.get('code');
      response
        .writeHead(ok ? 200 : 400, { 'Content-Type': 'text/plain' })
        .end(ok ? 'Done. Return to the terminal.' : 'Authorization failed.');
      server.close();
      if (ok) resolve(query.get('code') as string);
      else reject(new Error(query.get('error') ?? 'State mismatch'));
    });
    server.listen(PORT, '127.0.0.1', () => {
      console.info(`\nOpen this URL and sign in as ${address}:\n\n${url}\n`);
    });
  });

  const tokens = await exchangeCode(code, REDIRECT_URI);
  const claims = tokens.idToken
    ? await verifyOAuthIdToken(tokens.idToken)
    : undefined;
  if (claims?.email?.toLowerCase() !== address) {
    throw new Error(
      `You signed in as ${claims?.email ?? 'an unknown account'}, not ${address}. Run it again.`,
    );
  }
  if (!tokens.refreshToken)
    throw new Error('Google returned no refresh token.');
  console.info(`Granted scopes: ${tokens.scopes.join(' ')}\n`);
  console.info('Add this line to server/.env on the API server:\n');
  console.info(`CODECRAFT_GMAIL_REFRESH_TOKEN=${tokens.refreshToken}\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
