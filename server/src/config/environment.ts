export function validateEnvironment(
  environment: Record<string, unknown>,
): Record<string, unknown> {
  const required = [
    'MONGODB_URI',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'FRONTEND_URL',
  ];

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
  durationToMilliseconds(String(environment.ACCESS_TOKEN_EXPIRY));
  durationToMilliseconds(String(environment.REFRESH_TOKEN_EXPIRY));
  return environment;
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
