# Tutoring Platform Frontend

React, TypeScript, and Vite client for the tutoring portal.

Install dependencies and start the frontend from this directory:

```sh
npm install
npm run dev
```

The Vite development server proxies `/api` requests to the backend port
configured by `server/.env` (`PORT`, default `3000`). Run the backend separately
from the `server` directory with `npm run start:dev`.

Create a production bundle with `npm run build`; preview it with
`npm run preview`.
