# Tutoring Platform Frontend

React, TypeScript, and Vite client for the tutoring portal.

Install dependencies and start the frontend from this directory:

```sh
npm install
npm run dev
```

Copy `client/.env.example` to `client/.env`. It holds `VITE_FRONTEND_PORT`
(default `5173`) and `VITE_BACKEND_PORT` (default `3000`); the Vite dev server
proxies `/api` requests to the backend on `VITE_BACKEND_PORT`, so it must match
`PORT` in `server/.env`. The backend in turn reads `FRONTEND_PORT` from
`server/.env` for CORS and email links. Run the backend separately from the
`server` directory with `npm run start:dev`.

Create a production bundle with `npm run build`; preview it with
`npm run preview`.
