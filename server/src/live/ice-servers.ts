import { createHmac } from 'node:crypto';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];
const DEFAULT_TURN_TTL_SECONDS = 4 * 60 * 60;

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * The STUN and TURN servers a browser should try, in the format RTCPeerConnection expects.
 *
 * STUN (free, public by default) lets two browsers discover their public addresses and connect
 * directly. TURN relays the video when a firewall blocks a direct connection. TURN is only included
 * when TURN_URLS and TURN_SECRET are set, and its password is temporary: coturn's `use-auth-secret`
 * mode accepts `username = <expiry>:<userId>` with `credential = base64(HMAC-SHA1(secret, username))`,
 * so nothing permanent ever reaches the browser.
 */
export function buildIceServers(
  userId: string,
  environment: Record<string, string | undefined> = process.env,
  now: Date = new Date(),
): IceServer[] {
  const stunUrls = environment.STUN_URLS
    ? list(environment.STUN_URLS)
    : DEFAULT_STUN_URLS;
  const servers: IceServer[] = stunUrls.length ? [{ urls: stunUrls }] : [];

  const turnUrls = list(environment.TURN_URLS);
  const secret = environment.TURN_SECRET;
  if (turnUrls.length && secret) {
    const ttl = Number(environment.TURN_CREDENTIAL_TTL_SECONDS);
    const seconds =
      Number.isInteger(ttl) && ttl > 0 ? ttl : DEFAULT_TURN_TTL_SECONDS;
    const expiry = Math.floor(now.getTime() / 1000) + seconds;
    const username = `${expiry}:${userId}`;
    const credential = createHmac('sha1', secret)
      .update(username)
      .digest('base64');
    servers.push({ urls: turnUrls, username, credential });
  }
  return servers;
}
