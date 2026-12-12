import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
/** Every event carries untrusted data from a browser, so handlers check each value themselves. */
type LiveEvents = Record<string, (...args: unknown[]) => void>;
import { verifyAccessToken } from '../auth/auth.middleware';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { auditContext } from '../common/audit/audit-context';
import { HttpError } from '../common/http-error';
import { LiveChatMessageModel, LiveSessionEventModel } from '../db/models';
import { buildIceServers, type IceServer } from './ice-servers';
import { resolveLiveAccess, type LiveAccess } from './live-access';
import { MAX_CHAT_MESSAGE_LENGTH } from './schemas/live-chat-message.schema';
import {
  LiveEventType,
  LiveParticipantRole,
} from './schemas/live-session-event.schema';
import {
  isWhiteboardOp,
  MAX_WHITEBOARD_OPS,
  type WhiteboardOp,
} from './whiteboard';

/** Mesh WebRTC: every browser sends its video to every other one, which stays smooth up to ~4. */
export const MAX_ROOM_PARTICIPANTS = 4;
const MAX_SIGNAL_BYTES = 64 * 1024;
const CHAT_HISTORY_LIMIT = 200;

export interface ChatMessage {
  id: string;
  userId: string;
  senderName: string;
  role: LiveParticipantRole;
  text: string;
  sentAt: string;
}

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

interface Room {
  participants: Map<string, Participant>;
  whiteboard: WhiteboardOp[];
  recording: boolean;
}

/** What the gateway needs from the outside world; tests swap these for fakes. */
export interface LiveGatewayDependencies {
  authenticate: (token: string | undefined) => Promise<AuthenticatedUser>;
  resolveAccess: (
    user: AuthenticatedUser,
    classId: string,
  ) => Promise<LiveAccess>;
  iceServers: (userId: string) => IceServer[];
  recordEvent: (event: {
    classSessionId: string;
    userId: string;
    role: LiveParticipantRole;
    type: LiveEventType;
    at: Date;
  }) => Promise<void>;
  saveChat: (message: {
    classSessionId: string;
    userId: string;
    senderName: string;
    role: LiveParticipantRole;
    text: string;
  }) => Promise<ChatMessage>;
  chatHistory: (classSessionId: string) => Promise<ChatMessage[]>;
}

interface SocketData {
  user: AuthenticatedUser;
  displayName?: string;
  classId?: string;
  role?: LiveParticipantRole;
}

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

/** A small token bucket so one socket cannot flood the room or the database. */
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

export const defaultLiveDependencies: LiveGatewayDependencies = {
  authenticate: verifyAccessToken,
  resolveAccess: (user, classId) =>
    resolveLiveAccess(user, classId, { requireOpen: true }),
  iceServers: (userId) => buildIceServers(userId),
  recordEvent: async (event) => {
    await LiveSessionEventModel.create(event);
  },
  saveChat: async (message) => {
    const saved = await LiveChatMessageModel.create(message);
    return {
      id: String(saved._id),
      userId: saved.userId,
      senderName: saved.senderName,
      role: saved.role,
      text: saved.text,
      sentAt: saved.createdAt.toISOString(),
    };
  },
  chatHistory: async (classSessionId) => {
    const messages = await LiveChatMessageModel.find({ classSessionId })
      .sort({ createdAt: -1 })
      .limit(CHAT_HISTORY_LIMIT)
      .lean()
      .exec();
    return messages.reverse().map((message) => ({
      id: String(message._id),
      userId: message.userId,
      senderName: message.senderName,
      role: message.role,
      text: message.text,
      sentAt: message.createdAt.toISOString(),
    }));
  },
};

/**
 * The live-class signaling server. Browsers send each other their WebRTC offers, answers and network
 * candidates through it; the video itself flows browser to browser (or through TURN), never here.
 * It also carries chat, the whiteboard and the room's presence, and records joins for attendance.
 */
export function attachLiveGateway(
  httpServer: HttpServer,
  options: {
    corsOrigin: string;
    dependencies?: Partial<LiveGatewayDependencies>;
  },
) {
  const deps: LiveGatewayDependencies = {
    ...defaultLiveDependencies,
    ...options.dependencies,
  };
  const rooms = new Map<string, Room>();
  const io = new Server<LiveEvents, LiveEvents, LiveEvents, SocketData>(
    httpServer,
    {
      path: '/socket.io',
      cors: { origin: options.corsOrigin, credentials: true },
      maxHttpBufferSize: 100_000,
      serveClient: false,
    },
  );

  io.use((socket, next) => {
    const token = asRecord(socket.handshake.auth).token;
    deps
      .authenticate(typeof token === 'string' ? token : undefined)
      .then((user) => {
        socket.data.user = user;
        next();
      })
      .catch(() => next(new Error('unauthorized')));
  });

  const roomOf = (socket: LiveSocket) => {
    const classId = socket.data.classId;
    return classId ? rooms.get(classId) : undefined;
  };

  const leave = async (socket: LiveSocket) => {
    const { classId, role, user } = socket.data;
    if (!classId || !role) return;
    socket.data.classId = undefined;
    socket.data.role = undefined;
    await socket.leave(classId);
    const room = rooms.get(classId);
    if (room?.participants.delete(socket.id)) {
      socket.to(classId).emit('peer-left', { socketId: socket.id });
      if (room.participants.size === 0) rooms.delete(classId);
      await asActor(user, () =>
        deps.recordEvent({
          classSessionId: classId,
          userId: user.id,
          role,
          type: LiveEventType.LEFT,
          at: new Date(),
        }),
      ).catch((error: unknown) =>
        console.error('Failed to record live class leave', error),
      );
    }
  };

  io.on('connection', (socket: LiveSocket) => {
    const allow = rateLimiter(150, 60);
    const allowChat = rateLimiter(5, 1);

    socket.on('join', (payload: unknown, ackValue: unknown) => {
      const ack = asAck(ackValue);
      const classId = asRecord(payload).classId;
      void (async () => {
        if (typeof classId !== 'string') {
          ack({ ok: false, error: 'Class not found' });
          return;
        }
        const user = socket.data.user;
        const access = await deps.resolveAccess(user, classId);
        if (socket.data.classId) await leave(socket);

        let room = rooms.get(classId);
        // The same person joining again (a new tab, a reconnect) replaces their old connection.
        for (const participant of room?.participants.values() ?? []) {
          if (participant.userId !== user.id) continue;
          const old = io.sockets.sockets.get(participant.socketId);
          if (old) {
            old.emit('replaced');
            await leave(old);
            old.disconnect(true);
          } else {
            room?.participants.delete(participant.socketId);
          }
        }
        room = rooms.get(classId);
        if (room && room.participants.size >= MAX_ROOM_PARTICIPANTS) {
          ack({ ok: false, error: 'This class room is full' });
          return;
        }
        if (!room) {
          room = { participants: new Map(), whiteboard: [], recording: false };
          rooms.set(classId, room);
        }

        const participant: Participant = {
          socketId: socket.id,
          userId: user.id,
          name: access.displayName,
          role: access.role,
          media: { audio: true, video: true, screen: false },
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
          ).catch((error: unknown) =>
            console.error('Failed to record live class join', error),
          ),
        ]);

        ack({
          ok: true,
          self: participant,
          peers,
          iceServers: deps.iceServers(user.id),
          chat: history,
          whiteboard: room.whiteboard,
          recording: room.recording,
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
      const room = roomOf(socket);
      const participant = room?.participants.get(socket.id);
      if (!room || !participant) return;
      const value = asRecord(payload);
      participant.media = {
        audio: value.audio === true,
        video: value.video === true,
        screen: value.screen === true,
      };
      socket
        .to(socket.data.classId as string)
        .emit('peer-media', { socketId: socket.id, media: participant.media });
    });

    socket.on('chat', (payload: unknown, ackValue: unknown) => {
      const ack = asAck(ackValue);
      const room = roomOf(socket);
      const { classId, role, user } = socket.data;
      const text = asRecord(payload).text;
      if (!room || !classId || !role) {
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
      void asActor(user, () =>
        deps.saveChat({
          classSessionId: classId,
          userId: user.id,
          senderName: socket.data.displayName ?? user.name,
          role,
          text: text.trim(),
        }),
      )
        .then((message) => {
          io.to(classId).emit('chat', message);
          ack({ ok: true });
        })
        .catch((error: unknown) => {
          console.error('Failed to save live chat message', error);
          ack({ ok: false, error: 'Your message could not be sent' });
        });
    });

    socket.on('whiteboard', (payload: unknown) => {
      if (!allow()) return;
      const room = roomOf(socket);
      if (!room || !isWhiteboardOp(payload)) return;
      if (
        payload.type === 'clear' &&
        socket.data.role !== LiveParticipantRole.TEACHER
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
      if (op.type === 'clear') {
        room.whiteboard = [];
      } else {
        room.whiteboard.push(op);
        if (room.whiteboard.length > MAX_WHITEBOARD_OPS)
          room.whiteboard.shift();
      }
      socket.to(socket.data.classId as string).emit('whiteboard', op);
    });

    // Only the teacher records, and everyone in the room is shown that a recording is running.
    socket.on('recording', (payload: unknown) => {
      const room = roomOf(socket);
      if (!room || socket.data.role !== LiveParticipantRole.TEACHER) return;
      room.recording = asRecord(payload).active === true;
      io.to(socket.data.classId as string).emit('recording', {
        active: room.recording,
      });
    });

    socket.on('end-class', () => {
      const classId = socket.data.classId;
      if (!classId || socket.data.role !== LiveParticipantRole.TEACHER) return;
      socket.to(classId).emit('class-ended');
      for (const id of rooms.get(classId)?.participants.keys() ?? []) {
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
