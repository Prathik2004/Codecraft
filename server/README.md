# Tutoring Platform API

Express/Node.js API for the React tutoring portal. The API stores users,
children, teacher/student links, courses, enrollments, curriculum, availability,
classes, assignments, quizzes, invoices, payments, announcements, and audit
records in MongoDB through Mongoose.

## Requirements and setup

Requirements: Node.js 22+ and MongoDB configured as a replica set. Transactions
are used for account/student provisioning, enrollment/invoice creation, and
class completion/payment creation.

For a fresh local single-node replica set, start MongoDB with `--replSet rs0`
and initialize it once:

```powershell
New-Item -ItemType Directory -Force C:\data\db
mongod --replSet rs0 --dbpath C:\data\db --bind_ip 127.0.0.1
mongosh "mongodb://127.0.0.1:27017/admin" --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27017'}]})"
```

Keep `mongod` running. Copy `.env.example` to `.env` in this `server` folder,
then set different random JWT secrets of at least 32 characters and configure
`MONGODB_URI`. The API verifies replica-set support on startup.

Install backend dependencies and run the API from this directory:

```powershell
npm install
npm run start:dev
```

`npm start` runs the production build in `dist`. Build it first with
`npm run build`. The API listens on `http://127.0.0.1:3000/api/v1` by default.

For the frontend, open a separate terminal in `client` and run `npm install`
followed by `npm run dev`.

To provision a teacher from this directory (the password is entered without
echoing):

```sh
npm run seed:teacher -- --email teacher@example.com --name "Teacher Name"
```

For an existing database that has the old unique teacher-role index, run:

```sh
npm run migrate:multi-teacher
```

For S3 assets uploaded before stable object URLs were stored in MongoDB, run:

```powershell
npm run migrate:s3-object-urls
```

## API overview

All endpoints are under `/api/v1`.

- `auth`: login, refresh, logout, current account, and password change.
- `enquiries`: public enquiry submission.
- `audit`: authenticated, actor-scoped audit history with date, action,
  category (`DATA`, `HTTP`, `EMAIL`, `AUTH`), outcome, entity and request id filters
  and bounded pagination.
- `teacher`: dashboard, students and links, courses/curriculum and asset
  uploads, enrollments, availability, classes, assignments/review, quizzes,
  invoices/payments, and announcements.
- `parent`: dashboard, children and teacher links, courses/curriculum,
  booking/classes, homework, quizzes, materials, progress, invoices, and
  announcements.

Request bodies are validated and unknown fields are rejected. Role ownership is
enforced in service queries as well as by route middleware. Children do not
have login accounts; a parent account can manage each of its children.

Teacher lesson slides and expected-result images are stored in an S3-compatible
bucket. Configure `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`;
set `S3_ENDPOINT` for services such as MinIO, `S3_REGION` for the bucket region,
and `S3_FORCE_PATH_STYLE` when required by the provider. Asset reads use signed
URLs controlled by `S3_SIGNED_URL_TTL_SECONDS` (60–3600 seconds). Uploads go
through the API, are limited to 25 MB, and accept PDF/PPT/PPTX slides or
JPG/PNG/WebP expected-result images. These S3 values are only required when an
asset is uploaded or retrieved.

MongoDB stores a stable, unsigned S3 object URL alongside each asset key
(`LessonResource.url` or `Lesson.expectedImageUrl`). These stored URLs are object
locations, not public download links. Authorized API responses continue to
receive short-lived signed URLs.

API errors use `{ statusCode, message, code, field? }`; unexpected internal
errors return a safe generic message while details are logged server-side.

## Live classes

Classes have a built-in video room at `/live/<classId>` with video, screen share, chat, a whiteboard
and recording, plus classroom tools: a shared code editor, lesson panel, homework, timer and agenda,
focus check, captions, quiet parent watching, connection quality and a class timeline. All with no
paid video service. WebRTC carries the media browser to browser, and
Socket.IO on this API handles signaling (`src/live/`). Attendance is suggested from when the student
was in the room. For deployment (nginx WebSocket settings, `VITE_LIVE_URL` on Vercel, and the optional
self-hosted coturn TURN relay), see [docs/live-classes.md](docs/live-classes.md).

## Email (Gmail)

All email goes through Gmail: Nodemailer builds each message and the Gmail API sends it.
System emails (enrollment, password reset) come from the shared Codecraft Gmail account set in
`CODECRAFT_GMAIL_ADDRESS` / `CODECRAFT_GMAIL_REFRESH_TOKEN`. Class, homework and fee emails to
parents come from the teacher's own Gmail once they click **Connect Gmail** in Settings (only
the Google account matching their Codecraft login is accepted), and otherwise from the Codecraft
account with Reply-To set to the teacher. Bounces are recorded through Gmail push notifications.
Setup, environment variables and a full testing walkthrough are in
[docs/gmail-email.md](docs/gmail-email.md).

## Student onboarding email

When a teacher creates a new parent login, the one-time
password and sign-in link are emailed to the parent email address. Adding a
learner to an established parent account sends a notification without changing
that account's password. If the parent has not yet changed their initial
one-time password, a teacher can resend the invitation from the learner list;
this rotates the temporary password and refreshes its seven-day expiry. If
delivery fails, the learner remains registered and the API reports
`emailSent: false`; the one-time password remains available to the teacher for
secure manual delivery.

## Audit records

Every operation is written to the `audit_logs` collection. Each entry has the
actor (user id and role, or `ANONYMOUS`/`SYSTEM`), action, outcome
(`SUCCESS`/`FAILURE`), entity and entity id, timestamp, request id, IP and user
agent. Entries come in four categories:

- `DATA`: every create, update and delete on every Mongoose model (save/create,
  insertMany, update/replace/delete, one or many), with redacted before/after
  values for each changed field. The audit plugin is applied to all models in
  `src/db/models.ts`, and the insert joins the mutation's MongoDB session when
  there is one, so it commits or rolls back with it.
- `HTTP`: one entry per API request, reads included (`/health` is skipped):
  method, path, matched route, status code, duration, redacted query and body,
  uploaded file names/sizes, and the error code and message on failure.
- `EMAIL`: one entry per email attempt (`EMAIL_SEND`): template, recipient, sending
  Gmail address, whether it went from the teacher's Gmail or the Codecraft account (and
  why, if it fell back), subject, Gmail message and thread ids, non-secret details (such
  as the learner's name), and Gmail's reason on failure. Bounces add an `EMAIL_BOUNCE`
  entry pointing at the original message. New email types get
  this automatically by going through `deliver`; pass an `EmailAuditInfo` to
  name their template.

- `AUTH`: sign-up, sign-in, sign-out, session refresh, password change, password
  reset request and password reset, each with the user id, role and email (the
  email as typed for failed attempts), outcome and a reason on failure such as
  `WRONG_PASSWORD`, `UNKNOWN_EMAIL`, `ACCOUNT_INACTIVE`,
  `EMAIL_ALREADY_REGISTERED`, `TOKEN_REVOKED` or `INVALID_OR_EXPIRED_LINK`.
  Gmail connections add `GMAIL_CONNECT` (with `ACCOUNT_MISMATCH` and similar reasons on
  failure), `GMAIL_DISCONNECT` and `GMAIL_RECONNECT_REQUIRED`.

All entries of one request share its `requestId`, which is also returned in the
`x-request-id` response header. Passwords, tokens, hashes, API keys, cookies and
email bodies are never stored. Audit history is exposed to the actor who
performed the operation.

## Security

Rate limits, injection and XSS protections, and the recommended DDoS setup in front of EC2 are described in [docs/security.md](docs/security.md).

## Validation

Run from this directory:

```sh
npm run build
npm test
npm run lint
```
