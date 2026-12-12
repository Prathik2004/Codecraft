export function validateEnvironment(
  environment: Record<string, unknown>,
): Record<string, unknown> {
  const required = ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];

  for (const key of required) {
    if (typeof environment[key] !== 'string' || !environment[key]) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
  }

  const accessSecret = environment.JWT_ACCESS_SECRET as string;
  const refreshSecret = environment.JWT_REFRESH_SECRET as string;
  if (accessSecret.length < 32 || refreshSecret.length < 32) {
    throw new Error('JWT secrets must be at least 32 characters long');
  }
  if (accessSecret === refreshSecret) {
    throw new Error('JWT access and refresh secrets must be different');
  }

  // The frontend's address comes from FRONTEND_PORT (local development). FRONTEND_URL can override it,
  // for example with a deployed domain.
  if (
    typeof environment.FRONTEND_URL !== 'string' ||
    !environment.FRONTEND_URL
  ) {
    const frontendPort = Number(environment.FRONTEND_PORT);
    if (
      !Number.isInteger(frontendPort) ||
      frontendPort < 1 ||
      frontendPort > 65_535
    ) {
      throw new Error(
        'Set FRONTEND_PORT (1-65535), or FRONTEND_URL, so the API knows where the frontend runs',
      );
    }
    environment.FRONTEND_URL = `http://127.0.0.1:${frontendPort}`;
  }
  let frontendUrl: URL;
  try {
    frontendUrl = new URL(environment.FRONTEND_URL as string);
  } catch {
    throw new Error('FRONTEND_URL must be an absolute URL');
  }
  if (!['http:', 'https:'].includes(frontendUrl.protocol)) {
    throw new Error('FRONTEND_URL must use HTTP or HTTPS');
  }
  environment.FRONTEND_URL = frontendUrl.origin;

  environment.ACCESS_TOKEN_EXPIRY ??= '15m';
  environment.REFRESH_TOKEN_EXPIRY ??= '7d';
  const port = Number(environment.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  environment.PORT = port;
  // How many reverse proxies (nginx, Cloudflare, a Vercel rewrite) sit in front of the API.
  // Without it every visitor looks like the proxy's IP and shares one rate limit.
  const trustProxy = Number(environment.TRUST_PROXY ?? 0);
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10) {
    throw new Error('TRUST_PROXY must be an integer between 0 and 10');
  }
  environment.TRUST_PROXY = trustProxy;
  // Live classes: TURN is optional, but when it is configured its shared secret must be strong.
  if (environment.TURN_URLS !== undefined && environment.TURN_URLS !== '') {
    if (typeof environment.TURN_URLS !== 'string') {
      throw new Error('TURN_URLS must be a string');
    }
    if (
      typeof environment.TURN_SECRET !== 'string' ||
      environment.TURN_SECRET.length < 32
    ) {
      throw new Error(
        'TURN_SECRET must be at least 32 characters when TURN_URLS is set',
      );
    }
    const urls = environment.TURN_URLS.split(',')
      .map((url) => url.trim())
      .filter(Boolean);
    if (!urls.length || urls.some((url) => !/^turns?:/.test(url))) {
      throw new Error(
        'TURN_URLS must be a comma-separated list of turn: or turns: URLs',
      );
    }
  }
  if (typeof environment.STUN_URLS === 'string' && environment.STUN_URLS) {
    const urls = environment.STUN_URLS.split(',')
      .map((url) => url.trim())
      .filter(Boolean);
    if (urls.some((url) => !/^stuns?:/.test(url))) {
      throw new Error(
        'STUN_URLS must be a comma-separated list of stun: or stuns: URLs',
      );
    }
  }
  validateGmailEnvironment(environment);
  durationToMilliseconds(String(environment.ACCESS_TOKEN_EXPIRY));
  durationToMilliseconds(String(environment.REFRESH_TOKEN_EXPIRY));
  return environment;
}

function present(environment: Record<string, unknown>, key: string): boolean {
  return typeof environment[key] === 'string' && environment[key].trim() !== '';
}

/** Each group is all-or-nothing: setting part of one is a configuration mistake. */
function requireGroup(
  environment: Record<string, unknown>,
  label: string,
  keys: string[],
): boolean {
  const missing = keys.filter((key) => !present(environment, key));
  if (missing.length === keys.length) return false;
  if (missing.length) {
    throw new Error(`${label} needs ${missing.join(', ')} to be set as well`);
  }
  return true;
}

/**
 * Gmail sending is optional (the server starts without it, and emails then fail as "not
 * configured"), but whatever is set must be complete and well-formed.
 */
export function validateGmailEnvironment(
  environment: Record<string, unknown>,
): void {
  const oauth = requireGroup(environment, 'Google OAuth', [
    'GOOGLE_OAUTH_CLIENT_ID',
    'GOOGLE_OAUTH_CLIENT_SECRET',
    'GOOGLE_OAUTH_REDIRECT_URI',
    'GMAIL_TOKEN_ENCRYPTION_KEY',
  ]);
  const codecraft = requireGroup(environment, 'The Codecraft Gmail account', [
    'CODECRAFT_GMAIL_ADDRESS',
    'CODECRAFT_GMAIL_REFRESH_TOKEN',
  ]);
  const push = requireGroup(environment, 'Gmail bounce tracking', [
    'GMAIL_PUBSUB_TOPIC',
    'GMAIL_PUSH_AUDIENCE',
    'GMAIL_PUSH_SERVICE_ACCOUNT',
  ]);
  if ((codecraft || push) && !oauth) {
    throw new Error(
      'Set GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI and GMAIL_TOKEN_ENCRYPTION_KEY to use Gmail',
    );
  }
  if (oauth) {
    const key = Buffer.from(
      String(environment.GMAIL_TOKEN_ENCRYPTION_KEY).trim(),
      'base64',
    );
    if (key.length !== 32) {
      throw new Error(
        'GMAIL_TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as base64 (openssl rand -base64 32)',
      );
    }
    let redirect: URL;
    try {
      redirect = new URL(String(environment.GOOGLE_OAUTH_REDIRECT_URI));
    } catch {
      throw new Error('GOOGLE_OAUTH_REDIRECT_URI must be an absolute URL');
    }
    const local = ['localhost', '127.0.0.1'].includes(redirect.hostname);
    if (redirect.protocol !== 'https:' && !local) {
      throw new Error(
        'GOOGLE_OAUTH_REDIRECT_URI must use HTTPS (HTTP is only allowed for localhost)',
      );
    }
  }
  if (
    codecraft &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      String(environment.CODECRAFT_GMAIL_ADDRESS),
    )
  ) {
    throw new Error('CODECRAFT_GMAIL_ADDRESS must be an email address');
  }
  if (push) {
    if (
      !/^projects\/[^/]+\/topics\/[^/]+$/.test(
        String(environment.GMAIL_PUBSUB_TOPIC),
      )
    ) {
      throw new Error(
        'GMAIL_PUBSUB_TOPIC must look like projects/<project-id>/topics/<topic>',
      );
    }
    try {
      if (
        new URL(String(environment.GMAIL_PUSH_AUDIENCE)).protocol !== 'https:'
      ) {
        throw new Error();
      }
    } catch {
      throw new Error(
        'GMAIL_PUSH_AUDIENCE must be the HTTPS URL of the push endpoint',
      );
    }
  }
  if (Object.keys(environment).some((key) => key.startsWith('SENDGRID_'))) {
    console.warn(
      'SENDGRID_* variables are no longer used and can be removed from the environment.',
    );
  }
}

export function durationToMilliseconds(duration: string): number {
  const match = /^(\d+)([smhd])$/.exec(duration);
  if (!match) {
    throw new Error(`Invalid token expiry duration: ${duration}`);
  }

  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) {
    throw new Error(`Invalid token expiry duration: ${duration}`);
  }
  const unit = match[2];
  const multiplier =
    unit === 's'
      ? 1_000
      : unit === 'm'
        ? 60_000
        : unit === 'h'
          ? 3_600_000
          : 86_400_000;
  const milliseconds = amount * multiplier;
  if (!Number.isSafeInteger(milliseconds)) {
    throw new Error(`Token expiry duration is too large: ${duration}`);
  }
  return milliseconds;
}
