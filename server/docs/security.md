# Security

What the app does to protect itself, what it cannot do on its own, and what to set up around it.

## What the code covers

### Injection (MongoDB's version of SQL injection)

MongoDB has no SQL, but the same attack exists: sending query operators instead of plain values,
for example `{"email": {"$ne": null}, "password": {"$gt": ""}}`, or `$where` / `$regex` to run code or
slow patterns.

- `src/common/security/request-guard.ts` runs on every request, before any route. It rejects any body,
  query string or route parameter that contains a key starting with `$`, a key containing `.`,
  `__proto__` / `constructor` / `prototype` (prototype pollution), null bytes, nesting deeper than 8
  levels, or more than 2,000 keys and values.
- Every request body is validated against a DTO with `whitelist` and `forbidNonWhitelisted`, so unknown
  fields are refused and each field must be the right type and length.
- Query values are type-checked in the routes (`limitValue`, `dateValue`, enum checks), so a value
  that should be a string can never arrive as an object.
- There is no free-text search on the server today. When one is added, build the pattern with
  `safeSearchPattern()` from `request-guard.ts`. It escapes regex characters and caps the length,
  which stops both injection and regex denial of service (ReDoS).

### Cross-site scripting (XSS)

- React escapes all text it renders, and the client has no `dangerouslySetInnerHTML`.
- Links and images built from saved data go through `safeHref()` (`client/src/pages/portal-utils.ts`),
  which only allows `http:` and `https:` URLs, so a `javascript:` link can never run. The API also
  only accepts `https://` URLs for resources and meeting links.
- `client/vercel.json` sends a strict Content-Security-Policy: scripts only from the site itself, no
  inline scripts, no `eval`, no plugins, and the site cannot be framed (clickjacking).
- Student code runs in `client/public/code-runner.html`, loaded in an iframe with
  `sandbox="allow-scripts"` and no `allow-same-origin`. It runs in an opaque origin, so it cannot read
  the portal's tokens, cookies or page, and its own policy blocks all network requests. Use the
  `SandboxFrame` component for any new place that runs student code. Do not use an `srcdoc` iframe:
  it inherits the portal's policy, so inline scripts would be blocked.
- Email templates escape every value they insert (`escapeHtml` in `src/email/templates/layout.ts`).

### Abuse, brute force and denial of service

Rate limits (`src/common/security/rate-limits.ts`) all answer `429` with the usual JSON error.

| Limit | Window | Counted per |
| --- | --- | --- |
| Every `/api` request | 300 per minute | IP |
| Creates, updates and deletes | 60 per minute | signed-in account |
| Sign-in | 5 per minute | IP |
| Sign-in | 10 per 15 minutes | email address, from any IP |
| Teacher sign-up | 3 per minute and 20 per day | IP |
| Forgot password | 3 per minute | IP |
| Forgot password emails | 5 per hour | email address |
| Change password | 5 per 15 minutes | signed-in account |
| Student invite and resend emails | 20 per hour | signed-in account |
| Lesson file uploads | 30 per 10 minutes | signed-in account |
| Contact enquiries | 5 per minute and 30 per day | IP |

Other limits:

- JSON bodies are capped at 1 MB, uploads at one 25 MB file with at most 10 small text fields.
- The HTTP server drops clients that take more than 20 seconds to send headers or 2 minutes to send a
  request (slowloris attacks), and keeps idle connections for only 5 seconds.

The counters are kept in memory. That is correct for one API process. If the API runs as several
processes or servers, give the limiters a shared store such as `rate-limit-redis`, or the limits
multiply by the number of processes.

**`TRUST_PROXY` must match the number of proxies in front of the API** (nginx = 1, plus Cloudflare = 2,
plus the Vercel rewrite = 3). If it is too low, every visitor looks like the proxy and they all share
one limit. If it is too high, attackers can fake their IP with an `X-Forwarded-For` header.

### Sessions, cookies and headers

- Access tokens are short-lived (15 minutes) JWTs signed with HS256, and only HS256 is accepted.
  Refresh tokens are rotated on every use, stored only as a hash, and revoked on logout and on
  password change.
- The refresh token lives in an `HttpOnly`, `Secure` cookie scoped to `/api/v1/auth`. The refresh and
  logout routes also reject requests whose `Origin` is not the frontend, which blocks cross-site
  request forgery against that cookie.
- CORS only allows the frontend's origin, and only the methods and headers the app uses.
- The API sends `helmet` headers with a `default-src 'none'` policy, HSTS, `no-referrer`,
  `Cache-Control: no-store` and a restrictive `Permissions-Policy`.
- Passwords are hashed with bcrypt. Reset tokens are random, single-use, hashed and expire after
  15 minutes.

### Uploads

Lesson files are checked three ways: the extension, the declared content type and the file's first
bytes (its signature) must all agree, and only PDF, PPT, PPTX, JPG, PNG and WebP are allowed. Files
are stored privately in S3 and served through short-lived signed URLs.

### Dependencies

Run `npm audit` in `server/` and `client/` regularly. The MongoDB driver is pinned to 6.22.0 through
`overrides` in `server/package.json`, which fixes an advisory where a timeout could expose another
user's database reply. Two lower-risk driver advisories (SRV redirect, OIDC host confusion) are only
fixed in Mongoose 9. This app does not use OIDC, so the remaining one only matters for
`mongodb+srv://` connections on a network where DNS can be tampered with. Plan the upgrade to
Mongoose 9 as its own change, because its middleware API changed and the audit plugin needs testing.

## What the code cannot do: large DDoS attacks

Rate limits stop one client or a small botnet. They cannot stop a large distributed attack: by the
time a request reaches Express, it has already used the server's bandwidth, connections and CPU. A
single EC2 instance can be knocked offline by traffic it never gets to reject. Protection against
that has to sit in front of the server.

### Recommended setup

1. **Put Cloudflare (the free plan is enough to start) in front of the API domain.** Move the
   domain's DNS to Cloudflare and turn on the orange-cloud proxy for the API hostname. Cloudflare
   absorbs volumetric attacks at no extra cost, and lets you add WAF and rate-limiting rules at the
   edge. Turn on "Bot Fight Mode" and set SSL to "Full (strict)".
2. **Only accept traffic from Cloudflare on the EC2 instance.** In the instance's security group,
   allow ports 80 and 443 only from [Cloudflare's IP ranges](https://www.cloudflare.com/ips/), so
   attackers cannot go around Cloudflare by hitting the server's IP directly. Keep SSH limited to your
   own IP, or use AWS Systems Manager instead of an open SSH port.
3. **Set `TRUST_PROXY`** to the real number of proxies (see above) once Cloudflare is in place.
4. **Add an edge rate limit for sign-in and password reset**, for example a Cloudflare rule on
   `/api/v1/auth/*` at around 20 requests per minute per IP, so floods are dropped before they reach
   EC2.
5. **nginx on EC2** (if used) can add a second layer: `limit_req_zone` and `limit_conn_zone` per IP,
   `client_max_body_size 26m`, and short `client_header_timeout` / `client_body_timeout`.
6. **AWS Shield Standard** is on for every AWS account automatically and covers network-layer floods
   against AWS. Shield Advanced (about $3,000 per month) is only worth it for a much larger business.
   AWS WAF in front of an Application Load Balancer is the AWS-native alternative to Cloudflare if you
   prefer to stay inside AWS.
7. **The frontend on Vercel** already sits behind Vercel's edge network, which has its own DDoS
   protection. The `/api` rewrite passes requests on to the API, so the API still needs the steps above.
8. **MongoDB**: keep the database off the public internet (Atlas IP access list or a private network),
   with a dedicated user that has only the permissions the app needs.

## Checklist for new code

- Validate every body with a DTO and `validateBody`. Give every string a `MaxLength` and every array an
  `ArrayMaxSize`.
- Type-check every query value before using it. Never pass `request.query` or `request.body` straight
  into a Mongoose filter.
- Use `safeSearchPattern()` for any search box.
- Add a limiter from `rate-limits.ts` to any route that sends email, uploads files, or is open without
  signing in.
- Render user content as text. Run user code only through `SandboxFrame`. Build links with `safeHref()`.
- Add any new domain the frontend connects to, frames, or loads from to the policy in `client/vercel.json`.
