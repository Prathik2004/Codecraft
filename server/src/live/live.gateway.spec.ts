import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { NotFoundException } from '../common/http-error';
import { UserRole } from '../users/schemas/user.schema';
import { attachLiveGateway, type ChatMessage } from './live.gateway';
import type { LiveAccess } from './live-access';
import {
  LiveEventType,
  LiveParticipantRole,
} from './schemas/live-session-event.schema';

const users: Record<string, AuthenticatedUser> = {
  teacher: {
    id: 't1',
    email: 't@x.test',
    name: 'Tess',
    role: UserRole.TEACHER,
  },
  parent: { id: 'p1', email: 'p@x.test', name: 'Pat', role: UserRole.PARENT },
  stranger: { id: 's1', email: 's@x.test', name: 'Sam', role: UserRole.PARENT },
};

const classSession = {
  id: 'class-1',
  scheduledAt: new Date('2026-12-12T10:00:00Z'),
  durationMinutes: 60,
  teacherId: 't1',
  childId: 'c1',
};

type JoinAck = {
  ok: boolean;
  error?: string;
  self?: { socketId: string; role: string };
  peers?: { socketId: string; name: string }[];
  chat?: ChatMessage[];
  iceServers?: unknown[];
};

describe('live class gateway', () => {
  let http: HttpServer;
  let gateway: Server;
  let url: string;
  const sockets: Socket[] = [];
  const events: { userId: string; type: LiveEventType }[] = [];

  beforeEach(async () => {
    events.length = 0;
    http = createServer();
    gateway = attachLiveGateway(http, {
      corsOrigin: 'http://localhost',
      dependencies: {
        authenticate: (token) => {
          const user = token ? users[token] : undefined;
          return user
            ? Promise.resolve(user)
            : Promise.reject(new Error('bad token'));
        },
        resolveAccess: (user, classId): Promise<LiveAccess> => {
          if (classId !== 'class-1' || user.id === 's1') {
            return Promise.reject(new NotFoundException('Class not found'));
          }
          return Promise.resolve({
            role:
              user.role === UserRole.TEACHER
                ? LiveParticipantRole.TEACHER
                : LiveParticipantRole.STUDENT,
            displayName: user.role === UserRole.TEACHER ? user.name : 'Kid',
            classSession,
            opensAt: new Date(0),
            closesAt: new Date(8_640_000_000_000),
          });
        },
        iceServers: () => [{ urls: ['stun:stun.example.com'] }],
        recordEvent: (event) => {
          events.push({ userId: event.userId, type: event.type });
          return Promise.resolve();
        },
        saveChat: (message) =>
          Promise.resolve({
            id: 'm1',
            userId: message.userId,
            senderName: message.senderName,
            role: message.role,
            text: message.text,
            sentAt: new Date().toISOString(),
          }),
        chatHistory: () => Promise.resolve([]),
      },
    });
    await new Promise<void>((resolve) => http.listen(0, resolve));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    await gateway.close();
  });

  function client(token: string) {
    const socket = connect(url, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    sockets.push(socket);
    return socket;
  }

  function join(socket: Socket, classId = 'class-1') {
    return new Promise<JoinAck>((resolve) =>
      socket.emit('join', { classId }, resolve),
    );
  }

  function next<T>(socket: Socket, event: string) {
    return new Promise<T>((resolve) => socket.once(event, resolve));
  }

  it('refuses a connection without a valid token', async () => {
    const socket = client('nobody');
    const error = await next<Error>(socket, 'connect_error');
    expect(error.message).toBe('unauthorized');
  });

  it('keeps people out of classes that are not theirs', async () => {
    const ack = await join(client('stranger'));
    expect(ack).toEqual({ ok: false, error: 'Class not found' });
  });

  it('introduces the teacher and the student and relays signals between them', async () => {
    const teacher = client('teacher');
    const teacherAck = await join(teacher);
    expect(teacherAck.ok).toBe(true);
    expect(teacherAck.peers).toEqual([]);
    expect(teacherAck.iceServers).toEqual([
      { urls: ['stun:stun.example.com'] },
    ]);

    const parent = client('parent');
    const joined = next<{ socketId: string; role: string }>(
      teacher,
      'peer-joined',
    );
    const parentAck = await join(parent);
    expect(parentAck.peers?.map((peer) => peer.name)).toEqual(['Tess']);
    expect((await joined).role).toBe(LiveParticipantRole.STUDENT);

    const signal = next<{ from: string; description: unknown }>(
      parent,
      'signal',
    );
    teacher.emit('signal', {
      to: parentAck.self?.socketId,
      description: { type: 'offer', sdp: 'v=0' },
    });
    expect(await signal).toEqual({
      from: teacherAck.self?.socketId,
      description: { type: 'offer', sdp: 'v=0' },
    });

    const chat = next<ChatMessage>(teacher, 'chat');
    parent.emit('chat', { text: '  hello  ' }, () => undefined);
    expect(await chat).toMatchObject({ text: 'hello', senderName: 'Kid' });

    const left = next(teacher, 'peer-left');
    parent.disconnect();
    await left;
    expect(events).toEqual([
      { userId: 't1', type: LiveEventType.JOINED },
      { userId: 'p1', type: LiveEventType.JOINED },
      { userId: 'p1', type: LiveEventType.LEFT },
    ]);
  });

  it('replaces an older connection when the same person joins again', async () => {
    const first = client('parent');
    await join(first);
    const replaced = next(first, 'replaced');
    const second = client('parent');
    const ack = await join(second);
    await replaced;
    expect(ack.ok).toBe(true);
    expect(ack.peers).toEqual([]);
  });

  it('only lets the teacher end the class', async () => {
    const teacher = client('teacher');
    await join(teacher);
    const parent = client('parent');
    await join(parent);

    let endedForTeacher = false;
    teacher.on('class-ended', () => {
      endedForTeacher = true;
    });
    parent.emit('end-class');
    const ended = next(parent, 'class-ended');
    teacher.emit('end-class');
    await ended;
    expect(endedForTeacher).toBe(false);
  });
});
