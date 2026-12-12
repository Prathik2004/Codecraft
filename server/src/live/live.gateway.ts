import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import * as Y from 'yjs';
import { verifyAccessToken } from '../auth/auth.middleware';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { auditContext } from '../common/audit/audit-context';
import { HttpError } from '../common/http-error';
import { buildIceServers, type IceServer } from './ice-servers';
import { resolveLiveAccess, type LiveAccess } from './live-access';
import {
  DEFAULT_LIVE_LIMITS,
  OpenSocketCounter,
  clientAddress,
  findUnsafeSocketKey,
  windowLimiter,
  type LiveConnectionLimits,
} from './live-limits';
import {
  createMongoLiveStore,
  type ChatMessage,
  type LiveStore,
} from './live-store';
import { MAX_CHAT_MESSAGE_LENGTH } from './schemas/live-chat-message.schema';
import {
  MAX_AGENDA_ITEMS,
  MAX_AGENDA_TEXT,
  MAX_CODE_LENGTH,
  MAX_NOTES_LENGTH,
  type AgendaItem,
} from './schemas/live-class-record.schema';
import {
  LiveEventType,
  LiveParticipantRole,
} from './schemas/live-session-event.schema';
import { MAX_CAPTION_LENGTH } from './schemas/live-transcript-line.schema';
import {
  isWhiteboardOp,
  MAX_WHITEBOARD_OPS,
  type WhiteboardOp,
} from './whiteboard';

export type { ChatMessage } from './live-store';

/** Mesh WebRTC: every browser sends its video to every other one, which stays smooth up to ~4. */
export const MAX_ROOM_PARTICIPANTS = 4;
const MAX_SIGNAL_BYTES = 64 * 1024;
const MAX_CODE_UPDATE_BYTES = 64 * 1024;
const CODE_SAVE_DELAY_MS = 5_000;

/**
 * Who may type in the shared code editor: everyone, only the student (the teacher watches), or only
 * the teacher (after the student handed over control).
 */
export type CodeMode = 'everyone' | 'student' | 'teacher';

export interface MediaState {
  audio: boolean;
  video: boolean;
  screen: boolean;
}

export interface Participant {
  socketId: string;
  userId: string;
  name: string;
  role: LiveParticipantRole;
  media: MediaState;
}

/** The lesson resource the teacher is showing to everyone, if any. */
export interface Presented {
  lessonId: string | null;
  resourceId: string | null;
}

interface Room {
  participants: Map<string, Participant>;
  whiteboard: WhiteboardOp[];
  recording: boolean;
  captions: boolean;
  code: Y.Doc;
  codeMode: CodeMode;
  codeDirty: boolean;
  codeSaveTimer?: NodeJS.Timeout;
  agenda: AgendaItem[];
  presented: Presented;
  /** Loaded from the database once, when the room opens. */
  ready: Promise<void>;
  notes: string;
}

/** What the gateway needs from the outside world; tests swap these for fakes. */
export interface LiveGatewayDependencies extends LiveStore {
  authenticate: (token: string | undefined) => Promise<AuthenticatedUser>;
  resolveAccess: (
    user: AuthenticatedUser,
    classId: string,
    options: { observe: boolean },
  ) => Promise<LiveAccess>;
  iceServers: (userId: string) => IceServer[];
}

interface SocketData {
  user: AuthenticatedUser;
  displayName?: string;
  classId?: string;
  role?: LiveParticipantRole;
  /** The caller's IP, used for the per-IP connection limits. */
  ip?: string;
}

/** Every event carries untrusted data from a browser, so handlers check each value themselves. */
type LiveEvents = Record<string, (...args: unknown[]) => void>;
type LiveSocket = Socket<LiveEvents, LiveEvents, LiveEvents, SocketData>;
type Ack = (response: Record<string, unknown>) => void;

function asAck(value: unknown): Ack {
  return typeof value === 'function' ? (value as Ack) : () => undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asBytes(value: unknown, max: number): Uint8Array | null {
  if (value instanceof Uint8Array && value.byteLength <= max) return value;
  if (value instanceof ArrayBuffer && value.byteLength <= max) {
    return new Uint8Array(value);
  }
  return null;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof HttpError ? error.message : fallback;
}

/** Writes audit entries as the person in the room, the same way an HTTP request would. */
function asActor<T>(user: AuthenticatedUser, work: () => Promise<T>) {
  return auditContext.run(
    { requestId: randomUUID(), actorId: user.id, actorRole: user.role },
    work,
  );
}

function logFailure(what: string) {
  return (error: unknown) => console.error(`Failed to ${what}`, error);
}

/** A small token bucket so one socket cannot flood the room or the database. */
/** The reactions anyone in a class can send (the client offers exactly these). */
export const LIVE_REACTIONS: readonly string[] = [
  '👍',
  '👎',
  '✌️',
  '✋',
  '🤟',
  '❤️',
  '🎉',
  '😂',
];

function rateLimiter(capacity: number, refillPerSecond: number) {
  let tokens = capacity;
  let last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(
      capacity,
      tokens + ((now - last) / 1000) * refillPerSecond,
    );
    last = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

export function canEditCode(role: LiveParticipantRole, mode: CodeMode) {
  if (role === LiveParticipantRole.OBSERVER) return false;
  if (mode === 'everyone') return true;
  return mode === 'student'
    ? role === LiveParticipantRole.STUDENT
    : role === LiveParticipantRole.TEACHER;
}

/** Checks an agenda sent by the teacher's browser and returns a clean copy, or null. */
export function parseAgenda(value: unknown): AgendaItem[] | null {
  if (!Array.isArray(value) || value.length > MAX_AGENDA_ITEMS) return null;
  const items: AgendaItem[] = [];
  for (const raw of value) {
    const item = asRecord(raw);
    if (
      typeof item.id !== 'string' ||
      !item.id ||
      item.id.length > 64 ||
      typeof item.text !== 'string' ||
      !item.text.trim() ||
      item.text.length > MAX_AGENDA_TEXT ||
      typeof item.done !== 'boolean'
    ) {
      return null;
    }
    items.push({ id: item.id, text: item.text.trim(), done: item.done });
  }
  return items;
}

export const defaultLiveDependencies = (): LiveGatewayDependencies => ({
  ...createMongoLiveStore(),
  authenticate: verifyAccessToken,
  resolveAccess: (user, classId, { observe }) =>
    resolveLiveAccess(user, classId, { requireOpen: true, observe }),
  iceServers: (userId) => buildIceServers(userId),
});

/**
 * The live-class signaling server. Browsers send each other their WebRTC offers, answers and network
 * candidates through it; the video itself flows browser to browser (or through TURN), never here.
 * It also carries the classroom tools: chat, whiteboard, the shared code editor (a Yjs document, so
 * two people typing at once never overwrite each other), agenda, captions and presence.
 */
export function attachLiveGateway(
  httpServer: HttpServer,
  options: {
    corsOrigin: string;
    dependencies?: Partial<LiveGatewayDependencies>;
    /** Same value as Express's `trust proxy` (TRUST_PROXY), so client IPs match the HTTP limits. */
    trustProxy?: number;
    limits?: Partial<LiveConnectionLimits>;
  },
) {
  const limits = { ...DEFAULT_LIVE_LIMITS, ...options.limits };
  const socketsByIp = new OpenSocketCounter(limits.maxSocketsPerIp);
  const socketsByUser = new OpenSocketCounter(limits.maxSocketsPerUser);
  const allowConnectAttempt = windowLimiter(
    limits.connectsPerIpPerMinute,
    60_000,
  );
  const deps: LiveGatewayDependencies = {
    ...defaultLiveDependencies(),
    ...options.dependencies,
  };
  const rooms = new Map<string, Room>();
  const io = new Server<LiveEvents, LiveEvents, LiveEvents, SocketData>(
    httpServer,
    {
      path: '/socket.io',
      // Also answer "/socket.io?…" without the trailing slash: Vercel's rewrite drops that slash
      // when it forwards the request here, and the request then fell through to a 404.
      addTrailingSlash: false,
      cors: { origin: options.corsOrigin, credentials: true },
      maxHttpBufferSize: 100_000,
      serveClient: false,
    },
  );

  const codeText = (room: Room) => room.code.getText('code').toJSON();
  const codeLanguage = (room: Room) => {
    const language = room.code.getMap('meta').get('language');
    return typeof language === 'string' ? language.slice(0, 20) : undefined;
  };

  const saveCode = (classId: string, room: Room) => {
    if (room.codeSaveTimer) clearTimeout(room.codeSaveTimer);
    room.codeSaveTimer = undefined;
    if (!room.codeDirty) return Promise.resolve();
    room.codeDirty = false;
    return deps
      .saveCode(classId, codeText(room), codeLanguage(room))
      .catch(logFailure('save the class code'));
  };

  const openRoom = (classId: string): Room => {
    const existing = rooms.get(classId);
    if (existing) return existing;
    const room: Room = {
      participants: new Map(),
      whiteboard: [],
      recording: false,
      captions: false,
      code: new Y.Doc(),
      codeMode: 'everyone',
      codeDirty: false,
      agenda: [],
      presented: { lessonId: null, resourceId: null },
      notes: '',
      ready: Promise.resolve(),
    };
    // A class that was left and rejoined carries on with its saved code, agenda and notes.
    room.ready = deps
      .loadRecord(classId)
      .then((record) => {
        room.agenda = record.agenda;
        room.notes = record.notes;
        if (record.finalCode && codeText(room) === '') {
          room.code.transact(() => {
            room.code.getText('code').insert(0, record.finalCode ?? '');
            if (record.codeLanguage) {
              room.code.getMap('meta').set('language', record.codeLanguage);
            }
          });
        }
      })
      .catch(logFailure('load the class record'));
    rooms.set(classId, room);
    return room;
  };

  const closeRoomIfEmpty = (classId: string, room: Room) => {
    if (room.participants.size > 0) return;
    void saveCode(classId, room);
    room.code.destroy();
    rooms.delete(classId);
  };

  // Connection limits run before sign-in, so a flood of handshakes never reaches token checks.
  io.use((socket, next) => {
    const ip = clientAddress(
      socket.handshake.address,
      socket.handshake.headers['x-forwarded-for'],
      options.trustProxy ?? 0,
    );
    socket.data.ip = ip;
    if (!allowConnectAttempt(ip) || !socketsByIp.hasRoom(ip)) {
      next(new Error('too_many_connections'));
      return;
    }
    next();
  });

  io.use((socket, next) => {
    const token = asRecord(socket.handshake.auth).token;
    deps
      .authenticate(typeof token === 'string' ? token : undefined)
      .then((user) => {
        if (!socketsByUser.hasRoom(user.id)) {
          next(new Error('too_many_connections'));
          return;
        }
        socket.data.user = user;
        next();
      })
      .catch(() => next(new Error('unauthorized')));
  });

  const roomOf = (socket: LiveSocket) => {
    const classId = socket.data.classId;
    return classId ? rooms.get(classId) : undefined;
  };

  const socketsWithRole = (room: Room, role: LiveParticipantRole) =>
    [...room.participants.values()]
      .filter((participant) => participant.role === role)
      .map((participant) => participant.socketId);

  const leave = async (socket: LiveSocket) => {
    const { classId, role, user } = socket.data;
    if (!classId || !role) return;
    socket.data.classId = undefined;
    socket.data.role = undefined;
    await socket.leave(classId);
    const room = rooms.get(classId);
    if (room?.participants.delete(socket.id)) {
      socket.to(classId).emit('peer-left', { socketId: socket.id });
      closeRoomIfEmpty(classId, room);
      await asActor(user, () =>
        deps.recordEvent({
          classSessionId: classId,
          userId: user.id,
          role,
          type: LiveEventType.LEFT,
          at: new Date(),
        }),
      ).catch(logFailure('record a live class leave'));
    }
  };

  io.on('connection', (socket: LiveSocket) => {
    const ip = socket.data.ip ?? 'unknown';
    const userId = socket.data.user.id;
    socketsByIp.add(ip);
    socketsByUser.add(userId);
    socket.once('disconnect', () => {
      socketsByIp.remove(ip);
      socketsByUser.remove(userId);
    });

    // Every event, whatever its own limit: an overall cap per socket, and no keys that could act as
    // MongoDB operators or pollute prototypes. A dropped event is simply ignored.
    const allowAny = rateLimiter(300, 120);
    socket.use((packet, next) => {
      if (!allowAny()) return;
      if (packet.slice(1).some((arg) => findUnsafeSocketKey(arg))) return;
      next();
    });

    const allow = rateLimiter(200, 80);
    const allowChat = rateLimiter(5, 1);
    const allowCaption = rateLimiter(20, 4);
    const allowFocus = rateLimiter(10, 0.5);
    const allowReaction = rateLimiter(6, 0.5);

    const inRoom = () => {
      const room = roomOf(socket);
      const { classId, role, user } = socket.data;
      return room && classId && role ? { room, classId, role, user } : null;
    };

    socket.on('join', (payload: unknown, ackValue: unknown) => {
      const ack = asAck(ackValue);
      const { classId, observe } = asRecord(payload);
      void (async () => {
        if (typeof classId !== 'string') {
          ack({ ok: false, error: 'Class not found' });
          return;
        }
        const user = socket.data.user;
        const access = await deps.resolveAccess(user, classId, {
          observe: observe === true,
        });
        if (socket.data.classId) await leave(socket);

        // The same person joining again in the same way (a new tab, a reconnect) replaces their
        // old connection. A parent may still be in the room once as the child and once watching.
        for (const participant of rooms.get(classId)?.participants.values() ??
          []) {
          if (
            participant.userId !== user.id ||
            participant.role !== access.role
          ) {
            continue;
          }
          const old = io.sockets.sockets.get(participant.socketId);
          if (old) {
            old.emit('replaced');
            await leave(old);
            old.disconnect(true);
          } else {
            rooms.get(classId)?.participants.delete(participant.socketId);
          }
        }
        const existing = rooms.get(classId);
        if (existing && existing.participants.size >= MAX_ROOM_PARTICIPANTS) {
          ack({ ok: false, error: 'This class room is full' });
          return;
        }
        const room = openRoom(classId);
        await room.ready;

        const sendsMedia = access.role !== LiveParticipantRole.OBSERVER;
        const participant: Participant = {
          socketId: socket.id,
          userId: user.id,
          name: access.displayName,
          role: access.role,
          media: { audio: sendsMedia, video: sendsMedia, screen: false },
        };
        const peers = [...room.participants.values()];
        room.participants.set(socket.id, participant);
        socket.data.classId = classId;
        socket.data.role = access.role;
        socket.data.displayName = access.displayName;
        await socket.join(classId);
        socket.to(classId).emit('peer-joined', participant);

        const [history] = await Promise.all([
          deps.chatHistory(classId).catch(() => [] as ChatMessage[]),
          asActor(user, () =>
            deps.recordEvent({
              classSessionId: classId,
              userId: user.id,
              role: access.role,
              type: LiveEventType.JOINED,
              at: new Date(),
            }),
          ).catch(logFailure('record a live class join')),
        ]);
        if (access.role === LiveParticipantRole.STUDENT) {
          void asActor(user, () => deps.notifyChildJoined(classId, user.id));
        }

        ack({
          ok: true,
          self: participant,
          peers,
          iceServers: deps.iceServers(user.id),
          chat: history,
          whiteboard: room.whiteboard,
          recording: room.recording,
          captions: room.captions,
          code: Y.encodeStateAsUpdate(room.code),
          codeMode: room.codeMode,
          agenda: room.agenda,
          presented: room.presented,
          notes:
            access.role === LiveParticipantRole.TEACHER
              ? room.notes
              : undefined,
          classSession: access.classSession,
          closesAt: access.closesAt.toISOString(),
        });
      })().catch((error: unknown) => {
        ack({
          ok: false,
          error: errorMessage(error, 'Unable to join the class'),
        });
      });
    });

    // WebRTC offers, answers and ICE candidates, passed only between people in the same room.
    socket.on('signal', (payload: unknown) => {
      if (!allow()) return;
      const room = roomOf(socket);
      const { to, description, candidate } = asRecord(payload);
      if (!room || typeof to !== 'string' || !room.participants.has(to)) return;
      if (to === socket.id) return;
      const message = { from: socket.id, description, candidate };
      if (Buffer.byteLength(JSON.stringify(message)) > MAX_SIGNAL_BYTES) return;
      io.to(to).emit('signal', message);
    });

    socket.on('media-state', (payload: unknown) => {
      if (!allow()) return;
      const current = inRoom();
      const participant = current?.room.participants.get(socket.id);
      if (!current || !participant) return;
      const value = asRecord(payload);
      const sendsMedia = current.role !== LiveParticipantRole.OBSERVER;
      participant.media = {
        audio: sendsMedia && value.audio === true,
        video: sendsMedia && value.video === true,
        screen: sendsMedia && value.screen === true,
      };
      socket
        .to(current.classId)
        .emit('peer-media', { socketId: socket.id, media: participant.media });
    });

    socket.on('chat', (payload: unknown, ackValue: unknown) => {
      const ack = asAck(ackValue);
      const current = inRoom();
      const text = asRecord(payload).text;
      if (!current) {
        ack({ ok: false, error: 'Join the class first' });
        return;
      }
      if (typeof text !== 'string' || !text.trim()) {
        ack({ ok: false, error: 'Write a message first' });
        return;
      }
      if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
        ack({
          ok: false,
          error: `Messages can be up to ${MAX_CHAT_MESSAGE_LENGTH} characters`,
        });
        return;
      }
      if (!allowChat()) {
        ack({ ok: false, error: 'You are sending messages too quickly' });
        return;
      }
      void asActor(current.user, () =>
        deps.saveChat({
          classSessionId: current.classId,
          userId: current.user.id,
          senderName: socket.data.displayName ?? current.user.name,
          role: current.role,
          text: text.trim(),
        }),
      )
        .then((message) => {
          io.to(current.classId).emit('chat', message);
          ack({ ok: true });
        })
        .catch((error: unknown) => {
          logFailure('save a live chat message')(error);
          ack({ ok: false, error: 'Your message could not be sent' });
        });
    });

    socket.on('whiteboard', (payload: unknown) => {
      if (!allow()) return;
      const current = inRoom();
      if (!current || current.role === LiveParticipantRole.OBSERVER) return;
      if (!isWhiteboardOp(payload)) return;
      if (
        payload.type === 'clear' &&
        current.role !== LiveParticipantRole.TEACHER
      ) {
        return;
      }
      // Rebuild the message so nothing beyond the known fields is passed on.
      const op: WhiteboardOp =
        payload.type === 'clear'
          ? { type: 'clear' }
          : {
              type: 'stroke',
              id: payload.id,
              color: payload.color,
              width: payload.width,
              points: payload.points.map(([x, y]) => [x, y]),
            };
      const { room } = current;
      if (op.type === 'clear') {
        room.whiteboard = [];
      } else {
        room.whiteboard.push(op);
        if (room.whiteboard.length > MAX_WHITEBOARD_OPS) {
          room.whiteboard.shift();
        }
      }
      socket.to(current.classId).emit('whiteboard', op);
    });

    // ---- Shared code editor
    socket.on('code-update', (payload: unknown) => {
      if (!allow()) return;
      const current = inRoom();
      const update = asBytes(payload, MAX_CODE_UPDATE_BYTES);
      if (!current || !update) return;
      const { room } = current;
      if (!canEditCode(current.role, room.codeMode)) {
        // Tell the browser to undo its local change by resending the real document.
        socket.emit('code-reset', Y.encodeStateAsUpdate(room.code));
        return;
      }
      try {
        Y.applyUpdate(room.code, update, socket.id);
      } catch {
        return;
      }
      if (codeText(room).length > MAX_CODE_LENGTH) {
        socket.emit('code-too-long');
        return;
      }
      room.codeDirty = true;
      room.codeSaveTimer ??= setTimeout(
        () => void saveCode(current.classId, room),
        CODE_SAVE_DELAY_MS,
      );
      socket.to(current.classId).emit('code-update', update);
    });

    // Cursors and selections: passed on, never stored.
    socket.on('code-awareness', (payload: unknown) => {
      if (!allow()) return;
      const current = inRoom();
      const update = asBytes(payload, 8 * 1024);
      if (!current || !update) return;
      if (current.role === LiveParticipantRole.OBSERVER) return;
      socket.to(current.classId).emit('code-awareness', update);
    });

    socket.on('code-mode', (payload: unknown) => {
      const current = inRoom();
      const mode = asRecord(payload).mode;
      if (
        !current ||
        !['everyone', 'student', 'teacher'].includes(String(mode))
      )
        return;
      // The student decides who types. The teacher can open the editor to everyone or hand it to the
      // student, but has to ask before taking it over (see code-request-control).
      const allowed =
        current.role === LiveParticipantRole.STUDENT ||
        (current.role === LiveParticipantRole.TEACHER && mode !== 'teacher');
      if (!allowed) return;
      current.room.codeMode = mode as CodeMode;
      io.to(current.classId).emit('code-mode', {
        mode,
        by: socket.data.displayName,
      });
    });

    socket.on('code-request-control', () => {
      const current = inRoom();
      if (!current || current.role !== LiveParticipantRole.TEACHER) return;
      for (const id of socketsWithRole(
        current.room,
        LiveParticipantRole.STUDENT,
      )) {
        io.to(id).emit('code-control-requested', {
          by: socket.data.displayName,
        });
      }
    });

    socket.on('code-control-declined', () => {
      const current = inRoom();
      if (!current || current.role !== LiveParticipantRole.STUDENT) return;
      for (const id of socketsWithRole(
        current.room,
        LiveParticipantRole.TEACHER,
      )) {
        io.to(id).emit('code-control-declined', {
          by: socket.data.displayName,
        });
      }
    });

    // Run: everyone runs the same code at the same moment, in their own sandboxed browser frame.
    socket.on('code-run', () => {
      if (!allow()) return;
      const current = inRoom();
      if (!current || current.role === LiveParticipantRole.OBSERVER) return;
      io.to(current.classId).emit('code-run', {
        by: socket.data.displayName,
        at: Date.now(),
      });
    });

    // ---- Agenda, notes and the lesson panel (teacher only)
    socket.on('agenda', (payload: unknown, ackValue: unknown) => {
      const ack = asAck(ackValue);
      const current = inRoom();
      if (!current || current.role !== LiveParticipantRole.TEACHER) return;
      const agenda = parseAgenda(asRecord(payload).items);
      if (!agenda) {
        ack({ ok: false, error: 'The agenda could not be saved' });
        return;
      }
      current.room.agenda = agenda;
      socket.to(current.classId).emit('agenda', agenda);
      void asActor(current.user, () => deps.saveAgenda(current.classId, agenda))
        .then(() => ack({ ok: true }))
        .catch((error: unknown) => {
          logFailure('save the agenda')(error);
          ack({ ok: false, error: 'The agenda could not be saved' });
        });
    });

    socket.on('notes', (payload: unknown, ackValue: unknown) => {
      const ack = asAck(ackValue);
      const current = inRoom();
      const text = asRecord(payload).text;
      if (!current || current.role !== LiveParticipantRole.TEACHER) return;
      if (typeof text !== 'string' || text.length > MAX_NOTES_LENGTH) {
        ack({
          ok: false,
          error: `Notes can be up to ${MAX_NOTES_LENGTH} characters`,
        });
        return;
      }
      current.room.notes = text;
      void asActor(current.user, () => deps.saveNotes(current.classId, text))
        .then(() => ack({ ok: true }))
        .catch((error: unknown) => {
          logFailure('save the class notes')(error);
          ack({ ok: false, error: 'Your notes could not be saved' });
        });
    });

    socket.on('present', (payload: unknown) => {
      const current = inRoom();
      if (!current || current.role !== LiveParticipantRole.TEACHER) return;
      const { lessonId, resourceId } = asRecord(payload);
      const clean = (value: unknown) =>
        typeof value === 'string' && value.length <= 64 ? value : null;
      current.room.presented = {
        lessonId: clean(lessonId),
        resourceId: clean(resourceId),
      };
      socket.to(current.classId).emit('present', current.room.presented);
    });

    // ---- Focus check: the student's tab went to the background or came back.
    socket.on('focus', (payload: unknown) => {
      const current = inRoom();
      if (!current || current.role !== LiveParticipantRole.STUDENT) return;
      if (!allowFocus()) return;
      const visible = asRecord(payload).visible === true;
      for (const id of socketsWithRole(
        current.room,
        LiveParticipantRole.TEACHER,
      )) {
        io.to(id).emit('peer-focus', { socketId: socket.id, visible });
      }
      void asActor(current.user, () =>
        deps.recordEvent({
          classSessionId: current.classId,
          userId: current.user.id,
          role: current.role,
          type: visible ? LiveEventType.FOCUS_BACK : LiveEventType.FOCUS_LOST,
          at: new Date(),
        }),
      ).catch(logFailure('record a focus change'));
    });

    // ---- Reactions: a big emoji over someone's video, from a hand gesture or the reaction button.
    socket.on('reaction', (payload: unknown) => {
      const current = inRoom();
      if (!current || current.role === LiveParticipantRole.OBSERVER) return;
      const emoji = asRecord(payload).emoji;
      if (typeof emoji !== 'string' || !LIVE_REACTIONS.includes(emoji)) return;
      if (!allowReaction()) return;
      socket
        .to(current.classId)
        .emit('peer-reaction', { socketId: socket.id, emoji });
    });

    // ---- Captions: each browser transcribes its own microphone and shares the text.
    socket.on('captions', (payload: unknown) => {
      const current = inRoom();
      if (!current || current.role === LiveParticipantRole.OBSERVER) return;
      current.room.captions = asRecord(payload).active === true;
      io.to(current.classId).emit('captions', {
        active: current.room.captions,
        by: socket.data.displayName,
      });
    });

    socket.on('caption', (payload: unknown) => {
      if (!allowCaption()) return;
      const current = inRoom();
      if (!current || !current.room.captions) return;
      if (current.role === LiveParticipantRole.OBSERVER) return;
      const { text, final } = asRecord(payload);
      if (typeof text !== 'string' || !text.trim()) return;
      const line = text.trim().slice(0, MAX_CAPTION_LENGTH);
      socket.to(current.classId).emit('caption', {
        socketId: socket.id,
        name: socket.data.displayName,
        text: line,
        final: final === true,
      });
      if (final === true) {
        void asActor(current.user, () =>
          deps.saveTranscriptLine({
            classSessionId: current.classId,
            userId: current.user.id,
            speakerName: socket.data.displayName ?? current.user.name,
            role: current.role,
            text: line,
            at: new Date(),
          }),
        ).catch(logFailure('save a caption'));
      }
    });

    // Only the teacher records, and everyone in the room is shown that a recording is running.
    socket.on('recording', (payload: unknown) => {
      const current = inRoom();
      if (!current || current.role !== LiveParticipantRole.TEACHER) return;
      current.room.recording = asRecord(payload).active === true;
      io.to(current.classId).emit('recording', {
        active: current.room.recording,
      });
    });

    socket.on('end-class', () => {
      const current = inRoom();
      if (!current || current.role !== LiveParticipantRole.TEACHER) return;
      void saveCode(current.classId, current.room);
      socket.to(current.classId).emit('class-ended');
      for (const id of current.room.participants.keys()) {
        const other = io.sockets.sockets.get(id);
        if (other && other.id !== socket.id) {
          void leave(other).then(() => other.disconnect(true));
        }
      }
    });

    socket.on('leave', () => {
      void leave(socket);
    });

    socket.on('disconnect', () => {
      void leave(socket);
    });
  });

  return io;
}
