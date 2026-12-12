# Email through Gmail: setup and testing

Codecraft sends every email through Gmail. Nodemailer builds the message and the Gmail API sends it
(`users.messages.send`, scope `gmail.send`). There are two kinds of sender:

| Email | Sent from |
| --- | --- |
| Password reset, parent enrollment (has a one-time password) | The shared **Codecraft Gmail account** from `CODECRAFT_GMAIL_ADDRESS` |
| Class reminders, invoice/fee reminders, new homework, "your child joined class" | The **teacher's own Gmail** once they click **Connect Gmail** in Settings |
| Teacher emails when the teacher hasn't connected, Google revoked access, or their Gmail hit a sending limit | The Codecraft account, as "<Teacher> via Codecraft Learning", with **Reply-To: the teacher** |

Every attempt is written to `audit_logs` (category `EMAIL`, action `EMAIL_SEND`) with the sending
address, `sentVia` (`teacher` or `codecraft`), `fallbackReason` when it fell back, and Gmail's
`messageId` and `threadId`. Bounces add an `EMAIL_BOUNCE` entry that points at the original message.

## Do I have to add every teacher's Google account in Google Cloud Console?

No. Only the Codecraft account owns the Google Cloud project and its OAuth client. Teachers never
open the console: they click **Connect Gmail**, approve Google's consent screen, and that's it.

The one catch is the consent screen's **publishing status**:

- **Testing**: only Google accounts listed as *test users* (up to 100) can connect, and every refresh
  token, including `CODECRAFT_GMAIL_REFRESH_TOKEN`, **stops working after 7 days**. Fine for trying it
  out, not for real use.
- **In production, unverified**: any Google account can connect (up to 100 accounts in total), and
  tokens no longer expire after 7 days. Teachers see a "Google hasn't verified this app" warning and
  click *Advanced → Go to Codecraft* once.
- **In production, verified**: no warning and no user cap. `gmail.send` is a *sensitive* scope, so
  verification is Google's standard review (privacy policy, homepage, verified domain, a short demo
  video). It has no paid security assessment.

So add test users only while you're testing. Before real teachers use it, click **Publish app**
and, when you're ready, submit it for verification.

Teachers can only connect the Google account with the same email they sign in to Codecraft with.
The server pre-selects that account on Google's screen (`login_hint`), then checks the verified email
in Google's ID token. Any other account is refused, and its token is revoked right away.

## 1. Google Cloud setup (once, signed in as the Codecraft account)

1. Go to <https://console.cloud.google.com>, create a project (e.g. `codecraft`), and select it.
2. **APIs & Services → Library**: enable **Gmail API**. For bounce tracking, also enable **Cloud Pub/Sub API**.
3. **Google Auth Platform → Branding**: app name `Codecraft Learning`, support email, your homepage
   and privacy policy links, and the authorized domain(s) of your site and API (e.g. `pntr.dev`).
4. **Google Auth Platform → Audience**: user type **External**. While testing, add the Codecraft
   account and one or two teacher accounts as test users.
5. **Google Auth Platform → Data access → Add or remove scopes**: add `openid`, `.../auth/userinfo.email`
   and `https://www.googleapis.com/auth/gmail.send`. Add `https://www.googleapis.com/auth/gmail.metadata`
   only if you turn on bounce tracking (see step 3 below for why).
6. **Google Auth Platform → Clients → Create client**, type **Web application**. Under
   **Authorized redirect URIs** add:
   - `https://codecraft.pntr.dev/api/v1/gmail/oauth/callback` (production API)
   - `http://localhost:3000/api/v1/gmail/oauth/callback` (local development)
   - `http://localhost:53682/oauth2callback` (used once by `npm run gmail:authorize`)

   Copy the client ID and client secret.

## 2. Environment variables (`server/.env`)

The SendGrid variables are gone; delete `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL` and
`SENDGRID_FROM_NAME` from the EC2 `.env` (the server warns if they're still there).

```bash
GOOGLE_OAUTH_CLIENT_ID=1234-abc.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=GOCSPX-...
GOOGLE_OAUTH_REDIRECT_URI=https://codecraft.pntr.dev/api/v1/gmail/oauth/callback
GMAIL_TOKEN_ENCRYPTION_KEY=   # openssl rand -base64 32   (changing it later disconnects every teacher)
CODECRAFT_GMAIL_ADDRESS=hello@yourdomain.com
CODECRAFT_GMAIL_REFRESH_TOKEN=   # from the next step
CODECRAFT_GMAIL_FROM_NAME=Codecraft Learning
```

Get the Codecraft refresh token **on your own computer** (it opens a local callback on port 53682).
If you want bounce tracking, set the three `GMAIL_PUBSUB_*`/`GMAIL_PUSH_*` variables first so the
token includes the metadata scope:

```bash
cd server
npm run gmail:authorize
# open the printed URL, sign in as CODECRAFT_GMAIL_ADDRESS, approve
# copy the printed CODECRAFT_GMAIL_REFRESH_TOKEN=... line into the EC2 server/.env
```

The script refuses a different Google account than `CODECRAFT_GMAIL_ADDRESS`.

On EC2: edit `~/Codecraft/server/.env`, then `pm2 restart codecraft-api --update-env`. The server
checks the Gmail variables at start-up and names anything missing or malformed. It still starts
without them, but emails then fail as "not configured" and reminders stay off.

## 3. Bounce webhook (optional, Gmail push through Pub/Sub)

Gmail can't send bounces anywhere else: a "Delivery Status Notification (Failure)" from
`mailer-daemon@googlemail.com` lands in the inbox of whichever account sent the email. To notice
it, the server asks Gmail to **watch** that inbox (`users.watch`). Gmail publishes a tiny "inbox
changed" message to a Pub/Sub topic, and Pub/Sub pushes it to `POST /api/v1/gmail/push`. The server
then reads the headers of only the new inbox messages (From, Subject, X-Failed-Recipients). It keeps
the ones from mailer-daemon or postmaster, matches each to the email it answers by Gmail thread (or,
failing that, by failed recipient in the last 14 days), and writes an `EMAIL_BOUNCE` audit entry.

**Scope cost.** Watching an inbox needs `gmail.metadata`, which Google classes as **restricted**
(`gmail.send` is only *sensitive*). Verifying an app with a restricted scope needs a paid yearly
security assessment (CASA). So bounce tracking is split:

- **Codecraft inbox (default when the webhook is configured).** Covers password resets, enrollments
  and every fallback email. It's your own account, so you only grant the restricted scope once,
  through `npm run gmail:authorize`.
- **Teachers' inboxes (`GMAIL_WATCH_TEACHER_INBOXES=true`).** Teachers are asked for the metadata scope
  too, and must reconnect after you turn it on. Leave this off unless you accept the restricted-scope
  review, or stay at 100 or fewer users with the unverified-app warning.

Watches expire after 7 days. The server renews them automatically about a minute after start, then
every 6 hours.

Setup (replace `PROJECT_ID`; the console works too):

```bash
gcloud config set project PROJECT_ID
gcloud pubsub topics create gmail-notifications
# Let Gmail publish to the topic
gcloud pubsub topics add-iam-policy-binding gmail-notifications \
  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com --role=roles/pubsub.publisher
# Identity that Pub/Sub signs push requests as (needs no roles)
gcloud iam service-accounts create gmail-push --display-name="Gmail push to Codecraft API"
gcloud pubsub subscriptions create gmail-notifications-push \
  --topic=gmail-notifications \
  --push-endpoint=https://codecraft.pntr.dev/api/v1/gmail/push \
  --push-auth-service-account=gmail-push@PROJECT_ID.iam.gserviceaccount.com \
  --push-auth-token-audience=https://codecraft.pntr.dev/api/v1/gmail/push \
  --ack-deadline=30 --message-retention-duration=1d
```

Then add to `server/.env`:

```bash
GMAIL_PUBSUB_TOPIC=projects/PROJECT_ID/topics/gmail-notifications
GMAIL_PUSH_AUDIENCE=https://codecraft.pntr.dev/api/v1/gmail/push
GMAIL_PUSH_SERVICE_ACCOUNT=gmail-push@PROJECT_ID.iam.gserviceaccount.com
# GMAIL_WATCH_TEACHER_INBOXES=true   # optional, see above
```

**How requests are verified.** Every push carries `Authorization: Bearer <JWT>` signed by Google. The
server checks the signature against Google's keys, the issuer, the expiry, that the audience is
`GMAIL_PUSH_AUDIENCE`, and that the token's email is `GMAIL_PUSH_SERVICE_ACCOUNT`. Anything else gets
a 401 and is never processed. Each mailbox has a history cursor that moves with compare-and-set, so
duplicate or concurrent pushes record each bounce once, and a missed push is caught up by the next one.

If your project was created before April 2021, also grant the Pub/Sub service agent
`service-PROJECT_NUMBER@gcp-sa-pubsub.iam.gserviceaccount.com` the **Service Account Token Creator**
role on `gmail-push@...`. Otherwise Pub/Sub can't sign push tokens.

## 4. Testing it end to end

### 4.1 Automated tests

```bash
cd server && npm ci && npx jest      # 199 tests (Gmail sender, fallback, OAuth, connect flow, webhook, env)
cd ../client && npm ci && npm test   # 31 tests (Settings section, reconnect banner)
```

### 4.2 Local run

Use the `localhost` redirect URI in `server/.env`
(`GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3000/api/v1/gmail/oauth/callback`), set the variables
above, then `npm run start:dev` (server) and `npm run dev` (client). Leave the webhook variables unset
locally, because Pub/Sub can't reach `localhost`. Test the webhook on the deployed API.

Handy audit query (mongosh):

```js
db.audit_logs.find({ category: { $in: ['EMAIL', 'AUTH'] } })
  .sort({ occurredAt: -1 }).limit(10)
  .project({ action: 1, outcome: 1, email: 1, auth: 1, error: 1, occurredAt: 1 })
```

### 4.3 System email from the Codecraft account

1. Log out, go to **Forgot password**, and enter a parent or teacher email you can read.
2. **Expect:** an email from `Codecraft Learning <CODECRAFT_GMAIL_ADDRESS>`, also visible in that account's *Sent* folder.
3. **Audit:** `EMAIL_SEND`, `SUCCESS`, `template: 'password-reset'`, `sentVia: 'codecraft'`, with `messageId` and `threadId`. The reset token must not appear anywhere in the entry.

### 4.4 Connect Gmail (happy path)

1. Sign in as a teacher whose Codecraft email is a Google account (a test user, if the app is still in Testing).
2. Open **Settings** (gear icon in the dock), then **Connect Gmail**.
3. **Expect:** Google's screen with the teacher's email pre-selected, asking for "Send email on your behalf". Approve.
4. **Expect:** you land back on Settings with "Gmail connected", and the panel says "Parent emails are sent from <address>".
5. **Database:** `db.gmail_mailboxes.findOne({ teacherId: '<id>' })` shows `status: 'ACTIVE'`, and `refreshTokenCipher` starts with `v1.` with no readable token.
6. **Audit:** `GMAIL_CONNECT`, `SUCCESS`. The `HTTP` entry for `/api/v1/gmail/oauth/callback` has **no** `query` (the OAuth code isn't logged).

### 4.5 Account mismatch is rejected

1. In Settings, click **Connect Gmail**. On Google's screen choose **Use another account** and sign in with a different Google account (also a test user, if in Testing).
2. **Expect:** back on Settings: "That Google account isn't the one you sign in to Codecraft with…". Status is unchanged.
3. **Audit:** `GMAIL_CONNECT`, `FAILURE`, `error.code: 'ACCOUNT_MISMATCH'`, `auth.metadata.googleAccount` = the other account.
4. At <https://myaccount.google.com/connections>, signed in as the other account, Codecraft is **not** listed, because the server revoked the grant.

Also try:

- Untick "Send email on your behalf" on the consent screen. **Expect:** "Google didn't give permission to send email…" (`SEND_SCOPE_NOT_GRANTED`).
- Click **Cancel** on Google's screen. **Expect:** "You cancelled…" (`CONSENT_DENIED`).

### 4.6 Teacher emails come from the teacher's Gmail

The quickest trigger is homework: as the connected teacher, post a homework assignment to a course
with an enrolled learner whose parent email you can read. (Class reminders go out 1 hour before a
class. To test them, schedule a class for 30 minutes from now and set `REMINDER_INTERVAL_MINUTES=1`. The first
run is 30 seconds after start.)

- **Expect:** the parent gets "New homework…" **from the teacher's Gmail address**, and the email is in the teacher's Gmail *Sent* folder.
- **Audit:** `EMAIL_SEND`, `SUCCESS`, `template: 'assignment-posted'`, `sentVia: 'teacher'`, `email.from` = the teacher, no `fallbackReason`.
- The enrollment email for a new parent still comes from the Codecraft account (by design, because it carries a one-time password).

### 4.7 Fallback when not connected

1. Settings → **Disconnect Gmail**. The status reads "Parent emails go from the Codecraft address…". (Codecraft is also removed from the teacher's Google connections page.)
2. Post another homework.
3. **Expect:** From `"<Teacher> via Codecraft Learning" <CODECRAFT_GMAIL_ADDRESS>`. Hitting *Reply* in the parent's mail app addresses the teacher.
4. **Audit:** `sentVia: 'codecraft'`, `fallbackReason: 'TEACHER_GMAIL_NOT_CONNECTED'`. Also `GMAIL_DISCONNECT`.

### 4.8 Fallback and reconnect banner when Google revokes access

1. Connect Gmail again (4.4).
2. Signed in to the teacher's Google account, open <https://myaccount.google.com/connections> → Codecraft → **Delete all connections**.
3. Post homework.
4. **Expect:** the parent still gets the email, from the Codecraft account with Reply-To the teacher.
5. **Audit:** two entries for that email. First a `FAILURE` with `sentVia: 'teacher'` and `invalid_grant` in the error message, then a `SUCCESS` with `sentVia: 'codecraft'` and `fallbackReason: 'TEACHER_GMAIL_AUTH_FAILED'`. Plus one `GMAIL_RECONNECT_REQUIRED`.
6. Reload the teacher portal. **Expect:** the red "Reconnect your Gmail" banner on every section except Settings. **Reconnect Gmail** goes through Google again, and the banner disappears.

(A teacher who hits Gmail's daily sending limit also falls back, with `fallbackReason: 'TEACHER_GMAIL_SEND_FAILED'` and no banner.)

### 4.9 Webhook and bounces (deployed API)

1. Unauthenticated requests are refused:
   ```bash
   curl -i -X POST https://codecraft.pntr.dev/api/v1/gmail/push -H 'Content-Type: application/json' -d '{}'
   # → HTTP/2 401
   ```
2. About a minute after the API restarts with the webhook variables, `db.gmail_mailboxes.findOne({ address: '<CODECRAFT_GMAIL_ADDRESS>' })` shows a `historyId` and a `watchExpiresAt` about 7 days out. pm2 logs show `Gmail watches renewed { renewed: 1, failed: 0 }`.
3. Trigger a bounce: as a teacher, add a learner whose parent email is an address that can't exist, e.g. `codecraft-bounce-test-8x2k9q@gmail.com`. The enrollment email goes from the Codecraft account, and Gmail answers with "Address not found".
4. Within a minute, **Audit:** `EMAIL_BOUNCE`, `FAILURE`, `error.code: 'EMAIL_BOUNCED'`, `email.to` = that address, `email.template: 'student-enrollment'`, `email.messageId` = the original send's id, `email.metadata.matchedOriginal: true`.
5. In Cloud Console → Pub/Sub → Subscriptions → `gmail-notifications-push` → Metrics, push responses are 2xx. A 401 there means the audience or service account in `.env` doesn't match the subscription.
6. Teacher bounces (only with `GMAIL_WATCH_TEACHER_INBOXES=true`): add the metadata scope on the consent screen and have the teacher disconnect and reconnect. Settings then shows "Bounced emails are recorded…". Repeat step 3 with a homework email to a parent with a bad address. The `EMAIL_BOUNCE` entry has `sentVia: 'teacher'`.

### 4.10 Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Google shows `redirect_uri_mismatch` | `GOOGLE_OAUTH_REDIRECT_URI` isn't listed exactly (scheme, host, path) on the OAuth client |
| "Access blocked: app has not completed the Google verification process" | App is in Testing and the account isn't a test user |
| Everything worked, then stopped after a week | App still in Testing, so refresh tokens expire after 7 days. Publish the app, re-run `npm run gmail:authorize`, and have teachers reconnect |
| `Email delivery is not configured` in logs | `CODECRAFT_GMAIL_*` or Google OAuth variables missing on the server |
| Pushes all 401 | Audience or service account mismatch, or (old projects) the Pub/Sub agent lacks Token Creator |
| Pushes never arrive | Topic missing the `gmail-api-push@system.gserviceaccount.com` publisher grant, or Cloudflare/nginx blocking `POST /api/v1/gmail/push` |
