/**
 * Where the live-class WebSocket connects. In development the Vite dev server proxies /socket.io to
 * the API, so the page's own origin works. In production Vercel rewrites cannot carry WebSockets, so
 * VITE_LIVE_URL points straight at the API host (for example https://api.example.com).
 */
export const liveSocketUrl: string | undefined = import.meta.env.DEV
  ? undefined
  : import.meta.env.VITE_LIVE_URL || undefined
