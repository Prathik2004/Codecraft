import { apiBaseUrl } from '../lib/api-client'

/**
 * Where the live-class socket connects. In development the Vite dev server proxies /socket.io to the
 * API, so the page's own origin works. In production it connects straight to the API host, because
 * Vercel rewrites cannot carry WebSockets: VITE_LIVE_URL when set, otherwise the host of VITE_API_URL
 * (for example https://codecraft.pntr.dev/api/v1 gives https://codecraft.pntr.dev). With a relative
 * API URL it falls back to the page's own origin and Vercel's /socket.io rewrite.
 */
export function resolveLiveSocketUrl(liveUrl: string | undefined, apiUrl: string): string | undefined {
  if (liveUrl) return liveUrl
  try {
    const url = new URL(apiUrl)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined
  } catch {
    return undefined
  }
}

export const liveSocketUrl: string | undefined = import.meta.env.DEV
  ? undefined
  : resolveLiveSocketUrl(import.meta.env.VITE_LIVE_URL || undefined, apiBaseUrl)
