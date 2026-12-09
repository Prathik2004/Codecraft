/**
 * Base URL for every API call. In development the Vite dev server proxies `/api` to the backend.
 * In production set VITE_API_URL: `/api/v1` when the host rewrites `/api` to the backend
 * (see vercel.json), or the backend's full URL otherwise.
 */
export const apiBaseUrl: string = import.meta.env.DEV
  ? '/api/v1'
  : import.meta.env.VITE_API_URL ?? '/api/v1'
