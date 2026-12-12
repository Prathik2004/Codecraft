# Live classes

Codecraft has its own video class room, built on WebRTC, with no paid video service. This page
explains how it works and how to deploy it.

## How it works

```
 Teacher's browser  <──── video and audio (WebRTC, encrypted) ────>  Student's browser
        │                                                                   │
        └──────── Socket.IO: join, offers/answers, chat, whiteboard ────────┘
                                      │
                             Codecraft API (EC2)
```

- **Media is peer to peer.** Each class is one teacher and one child, so the two browsers connect
  directly (a "mesh"). Video never passes through the API. The client supports up to 4 people in a room
  (`MAX_ROOM_PARTICIPANTS`). Past about 4, a mesh gets too heavy for home internet, and group classes
  would need an SFU such as mediasoup.
- **Signaling** (`src/live/live.gateway.ts`) runs on Socket.IO on the same port as the API, at path
  `/socket.io`. The handshake carries the user's normal JWT access token. Joining checks that the user
  is the class's teacher or the parent of the class's child, that the class is `SCHEDULED`, and that it
  is within the join window (30 minutes before the start to 60 minutes after the scheduled end).
- **STUN** lets the browsers find their public addresses. By default these are Google's free public
  servers.
- **TURN** (optional, self-hosted coturn) relays video for the roughly 10 to 20% of users on networks
  that block direct connections, such as strict school or office firewalls. Without TURN those users
  can't connect.
- **Attendance**: every join and leave is saved in `livesessionevents`. When the teacher ends the class,
  `GET /api/v1/live/classes/:id/attendance` suggests PRESENT, LATE (joined more than 10 minutes after
  the start) or ABSENT, and the teacher confirms it through the normal "complete class" flow. That
  flow also creates the payment.
- **Chat** messages are saved in `livechatmessages`. Every write goes through the audit log like any
  other model.
- **Whiteboard** strokes go over the socket and are kept in memory while the room is open, so someone
  who rejoins sees the board.
- **Recording** happens entirely in the teacher's browser (canvas plus MediaRecorder) and downloads as
  a `.webm` file. The student sees a red "Recording" badge while it runs.

## Classroom tools

- **Shared code editor.** One Yjs document per room (`yjs`, `y-codemirror.next`). The server keeps a
  copy, checks every update against the room's typing mode (`everyone`, `student` = student has locked
  it, `teacher` = student handed control to the teacher) and sends `code-reset` when an update is refused.
  Run executes in each browser's sandboxed iframe, and the Run button runs it for everyone. The final
  code is saved to `liveclassrecords` every few seconds and when the class ends.
- **Request control.** The teacher asks, the student allows or declines. Only the student can lock the
  editor or give control to the teacher, and the student can take it back at any time.
- **Lesson panel.** `GET /api/v1/live/classes/:id/lesson` returns the course's lessons and the chosen
  lesson's resources with short-lived signed URLs. "Show to student" opens the same file on their side.
- **Homework and assessments.** Teachers prepare as many as they like for each class in the course
  editor ("Homework for after class" and "Assessments for after class"). These are saved as templates
  (`isTemplate: true` on assignments and quizzes) that parents never see. At the end of a live class
  the teacher picks one from a dropdown (this class's first, then the rest of the course) and assigns
  it with a due date. Assigning copies it to that child only (`targetChildIds`, `sourceTemplateId`,
  `classSessionId`), so the same template works for every student, and it can't be assigned twice to
  the same child. Writing a one-off homework is still possible. Quizzes made before this change stay
  visible to the whole course.
- **Timer and agenda.** The timer counts down to the scheduled end and opens the plan panel 5 minutes
  before. The agenda and teacher-only notes are saved to `liveclassrecords`.
- **Focus check.** When the student's tab is hidden, only the teacher sees "switched to another tab".
  The lobby tells the student the teacher can see this. Saved as `FOCUS_LOST`/`FOCUS_BACK` events,
  which attendance ignores.
- **Captions.** Each person's browser transcribes their own microphone with the Web Speech API and
  sends the text to the room. Final lines are saved to `livetranscriptlines`. This works in Chrome and
  Edge. Note that Chrome sends the audio to Google's speech service to do this.
- **Parent watching quietly.** Opening `/live/<id>?watch=1` (or "Watch quietly instead" in the lobby)
  joins as an `OBSERVER` with no camera or microphone. When the child first joins, the parent gets a
  "your child joined class" email with that link (sent once per class).
- **Reactions.** Hold up a thumbs up, thumbs down, peace sign, open hand or "rock on" and a big emoji
  appears over your video on both screens. There's also a reaction button with eight emoji. Gestures are
  recognised on the device with MediaPipe's Gesture Recognizer (Apache 2.0), about 5 times a second,
  and no video leaves the browser for this. The model (`client/public/mediapipe/gesture_recognizer.task`)
  and the WebAssembly runtime (copied from `@mediapipe/tasks-vision` at build time) are served from
  the site itself, so the CSP needs `'wasm-unsafe-eval'` in `script-src`. A gesture has to be held for
  half a second, and a second reaction needs a 3-second pause and a change of hand. People can turn
  gestures off in the reaction menu; it's off by default for browsers in data-saver mode. The server
  only relays the eight known emoji (socket `reaction` → `peer-reaction`), rate limited, and watchers
  can't send them.
- **Connection quality.** Each browser reads `getStats()` every 3 seconds (round trip, packet loss,
  bandwidth) and shows "your network is weak" before a call breaks.
- **Whiteboard pictures.** The board is saved as an image (`livewhiteboardsnapshots`, up to 20 per class)
  when the teacher clears it and when the class ends.
- **Timeline.** `/live/<id>/timeline`, linked from the class dialog after the class. Teachers see
  everything: joins and leaves, tab switches, chat, captions, notes, agenda, final code and whiteboard
  pictures. Parents (and so students) get only the chat and transcript; the server doesn't send them
  the rest.

## Endpoints and events

| | |
|---|---|
| `GET /api/v1/live/classes/:classId` | Room details, join window and ICE servers (teacher or the child's parent) |
| `GET /api/v1/live/classes/:classId/attendance` | Suggested attendance (teacher) |
| socket `join` | Returns `self`, `peers`, `iceServers`, `chat`, `whiteboard`, `recording` |
| socket `signal` `{ to, description?, candidate? }` | Relayed only to someone in the same room |
| `GET /api/v1/live/classes/:classId/lesson?lessonId=` | Course lessons and the lesson's materials with signed URLs |
| `POST /api/v1/live/classes/:classId/whiteboard-snapshots` | Save a board picture (teacher) |
| `GET /api/v1/live/classes/:classId/timeline` | Everything saved for the class (teacher); chat and transcript only (parent) |
| `GET /api/v1/live/classes/:classId/prepared-work` | Prepared homework and assessments for the course, and which this child already has (teacher) |
| `POST /api/v1/live/classes/:classId/assign-work` | `{ kind: HOMEWORK \| ASSESSMENT, templateId, dueAt? }` assigns one to the class's child (teacher) |
| `GET /api/v1/teacher/lessons/:lessonId/prepared-work`, `DELETE /api/v1/teacher/prepared-work/:kind/:id` | Course editor: list and remove prepared work. Create it with `isTemplate: true` on `POST /teacher/assignments` or `/teacher/quizzes` |
| socket `join` `{ classId, observe? }` | Also returns `code`, `codeMode`, `agenda`, `presented`, `captions`, and `notes` for the teacher. `observe` is parents only |
| socket `media-state`, `chat`, `whiteboard`, `recording`, `end-class`, `leave` | Room features. `recording`, `end-class` and clearing the whiteboard are teacher-only |
| socket `code-update`, `code-awareness`, `code-mode`, `code-request-control`, `code-control-declined`, `code-run` | Shared editor |
| socket `agenda`, `notes`, `present` | Teacher-only plan and lesson panel |
| socket `focus`, `captions`, `caption` | Focus check (student, seen by teacher only) and captions |

## Deploying

### 1. API (EC2)

Nothing new is required: Socket.IO shares the API's port. If nginx is in front of the API, it has to
pass WebSocket upgrades through:

```nginx
location /socket.io/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 120s;
}
```

Keep pm2 at **one instance** (`pm2 start dist/main.js --name codecraft-api`, not `-i max`). Rooms live
in memory, so several processes would need sticky sessions plus the Socket.IO Redis adapter.

### 2. Frontend (Vercel)

Vercel rewrites can't carry WebSockets, so the browser connects straight to the API host. In the
Vercel project settings, set:

```
VITE_LIVE_URL=https://<your API host>
```

`FRONTEND_URL` on the API must be the site's exact origin, which it already is for CORS.

### 3. TURN relay (recommended)

Install coturn on the EC2 instance (or a separate small one):

```bash
sudo apt-get install -y coturn
sudo sed -i 's/#TURNSERVER_ENABLED=1/TURNSERVER_ENABLED=1/' /etc/default/coturn
openssl rand -hex 32   # use this as the shared secret below and as TURN_SECRET in the API's .env
```

`/etc/turnserver.conf`:

```ini
listening-port=3478
tls-listening-port=5349
fingerprint
use-auth-secret
static-auth-secret=<the secret from above>
realm=<turn.your-domain>
external-ip=<the EC2 public IP>/<the EC2 private IP>
min-port=49160
max-port=49200
no-cli
no-multicast-peers
# Never relay into private networks (protects the EC2 instance and the VPC).
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
# Optional, for turns: on 5349 (works through firewalls that only allow TLS):
# cert=/etc/letsencrypt/live/<turn.your-domain>/fullchain.pem
# pkey=/etc/letsencrypt/live/<turn.your-domain>/privkey.pem
```

Then run `sudo systemctl enable --now coturn`.

**Security group:** open inbound 3478 TCP and UDP, 5349 TCP, and 49160 to 49200 UDP.

**DNS:** point `turn.your-domain` straight at the EC2 IP. If you use Cloudflare, it must be DNS only
(grey cloud), because Cloudflare can't proxy TURN.

**API `.env`:**

```
TURN_URLS=turn:turn.your-domain:3478?transport=udp,turn:turn.your-domain:3478?transport=tcp,turns:turn.your-domain:5349?transport=tcp
TURN_SECRET=<the same secret>
```

The API hands each user a temporary username and password (HMAC of the secret, valid for 4 hours by
default, `TURN_CREDENTIAL_TTL_SECONDS`), so the secret never reaches a browser.

**Cost:** coturn is free. Relayed calls use EC2 outbound bandwidth, about 1.3 GB per hour of relayed
720p call. AWS includes 100 GB of outbound data per month for free, and it's about $0.09/GB after that.
Most calls connect directly and use none.

**Checking it works:** open https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/,
add `turn:turn.your-domain:3478` with a username and credential from
`GET /api/v1/live/classes/<id>` (`iceServers`), and click "Gather candidates". A `relay` candidate means
TURN works.

## Testing locally

1. Start the API and the client as usual (`npm run start:dev`, `npm run dev`). The Vite dev server
   proxies `/socket.io` to the API.
2. Schedule a class that starts within the next 30 minutes.
3. Open the class from the teacher portal and click **Join live class**. In another browser, or a
   private window, sign in as the parent and join the same class.

Browsers only allow the camera on `https://` pages or on `localhost`/`127.0.0.1`. To test from a phone
on your Wi-Fi, use the deployed site or an HTTPS tunnel.
