import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import * as Y from 'yjs';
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
  courseId: 'course-1',
};

type JoinAck = {
  ok: boolean;
  code?: ArrayBuffer;
  codeMode?: string;
  notes?: string;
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
  let saved: {
    agenda?: unknown;
    notes?: string;
    code?: string;
    transcript: string[];
    notified: number;
  };

  beforeEach(async () => {
    events.length = 0;
    saved = { transcript: [], notified: 0 };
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
        resolveAccess: (user, classId, { observe }): Promise<LiveAccess> => {
          if (classId !== 'class-1' || user.id === 's1') {
            return Promise.reject(new NotFoundException('Class not found'));
          }
          return Promise.resolve({
            role:
              user.role === UserRole.TEACHER
                ? LiveParticipantRole.TEACHER
                : observe
                  ? LiveParticipantRole.OBSERVER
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
        loadRecord: () => Promise.resolve({ notes: 'saved notes', agenda: [] }),
        saveAgenda: (_classId, agenda) => {
          saved.agenda = agenda;
          return Promise.resolve();
        },
        saveNotes: (_classId, notes) => {
          saved.notes = notes;
          return Promise.resolve();
        },
        saveCode: (_classId, code) => {
          saved.code = code;
          return Promise.resolve();
        },
        saveTranscriptLine: (line) => {
          saved.transcript.push(line.text);
          return Promise.resolve();
        },
        notifyChildJoined: () => {
          saved.notified += 1;
          return Promise.resolve();
        },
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

  function join(socket: Socket, classId = 'class-1', observe = false) {
    return new Promise<JoinAck>((resolve) =>
      socket.emit('join', { classId, observe }, resolve),
    );
  }

  const tick = () => new Promise((resolve) => setTimeout(resolve, 100));

  function next<T>(socket: Socket, event: string) {
    return new Promise<T>((resolve) => socket.once(event, resolve));
  }

  it('answers polling requests with and without the trailing slash', async () => {
    // Vercel forwards "/socket.io/?…" as "/socket.io?…"; both must reach Socket.IO, not a 404.
    for (const path of ['/socket.io/', '/socket.io']) {
      const response = await fetch(`${url}${path}?EIO=4&transport=polling`);
      expect(response.status).toBe(200);
      expect(await response.text()).toMatch(/^0\{"sid":/);
    }
  });

  it('refuses a connection without a valid token', async () => {
    const socket = client('nobody');
    const error = await next<Error>(socket, 'connect_error');
    expect(error.message).toBe('unauthorized');
  });

  it('caps how many sockets one account can hold open', async () => {
    const open = Array.from({ length: 6 }, () => client('teacher'));
    await Promise.all(open.map((socket) => next(socket, 'connect')));
    const error = await next<Error>(client('teacher'), 'connect_error');
    expect(error.message).toBe('too_many_connections');
  });

  it('ignores events carrying MongoDB operator or prototype keys', async () => {
    const socket = client('teacher');
    const answer = new Promise((resolve) =>
      socket.emit(
        'join',
        { classId: 'class-1', $where: 'sleep(1000)' },
        resolve,
      ),
    );
    const outcome = await Promise.race([answer, tick().then(() => 'ignored')]);
    expect(outcome).toBe('ignored');
    expect((await join(socket)).ok).toBe(true);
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

  it('syncs the shared code and enforces who may type', async () => {
    const teacher = client('teacher');
    const teacherAck = await join(teacher);
    expect(teacherAck.notes).toBe('saved notes');
    const parent = client('parent');
    const parentAck = await join(parent);
    expect(parentAck.notes).toBeUndefined();

    const studentDoc = new Y.Doc();
    Y.applyUpdate(studentDoc, new Uint8Array(parentAck.code as ArrayBuffer));
    const received = next<ArrayBuffer>(teacher, 'code-update');
    studentDoc.on('update', (update: Uint8Array) =>
      parent.emit('code-update', update),
    );
    studentDoc.getText('code').insert(0, 'print("hi")');
    const teacherDoc = new Y.Doc();
    Y.applyUpdate(teacherDoc, new Uint8Array(await received));
    expect(teacherDoc.getText('code').toJSON()).toBe('print("hi")');

    // The student locks the editor; the teacher's edits are refused and corrected.
    const locked = next<{ mode: string }>(teacher, 'code-mode');
    parent.emit('code-mode', { mode: 'student' });
    expect((await locked).mode).toBe('student');
    const reset = next(teacher, 'code-reset');
    const teacherEdit = new Y.Doc();
    Y.applyUpdate(teacherEdit, Y.encodeStateAsUpdate(teacherDoc));
    teacherEdit.on('update', (update: Uint8Array) =>
      teacher.emit('code-update', update),
    );
    teacherEdit.getText('code').insert(0, '# teacher ');
    await reset;

    // The teacher cannot take control without asking, but can ask.
    teacher.emit('code-mode', { mode: 'teacher' });
    const asked = next<{ by: string }>(parent, 'code-control-requested');
    teacher.emit('code-request-control');
    expect((await asked).by).toBe('Tess');
    const granted = next<{ mode: string }>(teacher, 'code-mode');
    parent.emit('code-mode', { mode: 'teacher' });
    expect((await granted).mode).toBe('teacher');

    parent.disconnect();
    teacher.disconnect();
    await tick();
    expect(saved.code).toBe('print("hi")');
  });

  it('lets a parent watch quietly, and tells only the teacher about tab switches', async () => {
    const teacher = client('teacher');
    await join(teacher);
    const parent = client('parent');
    await join(parent);
    expect(saved.notified).toBe(1);

    const watcher = client('parent');
    const watching = next<{ role: string }>(teacher, 'peer-joined');
    const watcherAck = await join(watcher, 'class-1', true);
    expect(watcherAck.ok).toBe(true);
    expect((await watching).role).toBe(LiveParticipantRole.OBSERVER);
    expect(saved.notified).toBe(1);

    let watcherSawFocus = false;
    watcher.on('peer-focus', () => {
      watcherSawFocus = true;
    });
    const focus = next<{ visible: boolean }>(teacher, 'peer-focus');
    parent.emit('focus', { visible: false });
    expect((await focus).visible).toBe(false);
    expect(watcherSawFocus).toBe(false);

    // Observers cannot chat-edit code or draw.
    let teacherGotCode = false;
    teacher.on('code-update', () => {
      teacherGotCode = true;
    });
    const doc = new Y.Doc();
    doc.on('update', (update: Uint8Array) =>
      watcher.emit('code-update', update),
    );
    doc.getText('code').insert(0, 'x');
    await tick();
    expect(teacherGotCode).toBe(false);
  });

  it('shares reactions with the room, but only known emoji and not from watchers', async () => {
    const teacher = client('teacher');
    await join(teacher);
    const parent = client('parent');
    await join(parent);
    const watcher = client('parent');
    await join(watcher, 'class-1', true);

    const seen: string[] = [];
    teacher.on('peer-reaction', ({ emoji }: { emoji: string }) =>
      seen.push(emoji),
    );
    const reaction = next<{ socketId: string; emoji: string }>(
      teacher,
      'peer-reaction',
    );
    parent.emit('reaction', { emoji: '👍' });
    expect(await reaction).toEqual({ socketId: parent.id, emoji: '👍' });

    parent.emit('reaction', { emoji: '<script>' });
    parent.emit('reaction', { emoji: { $ne: 1 } });
    watcher.emit('reaction', { emoji: '🎉' });
    await tick();
    expect(seen).toEqual(['👍']);
  });

  it('saves the agenda, notes and final captions', async () => {
    const teacher = client('teacher');
    await join(teacher);
    const parent = client('parent');
    await join(parent);

    const agenda = next<unknown[]>(parent, 'agenda');
    const items = [{ id: 'a', text: 'Loops', done: false }];
    const agendaAck = await new Promise<{ ok: boolean }>((resolve) =>
      teacher.emit('agenda', { items }, resolve),
    );
    expect(agendaAck.ok).toBe(true);
    expect(await agenda).toEqual(items);
    expect(saved.agenda).toEqual(items);

    parent.emit('notes', { text: 'not allowed' }, () => undefined);
    await new Promise((resolve) =>
      teacher.emit('notes', { text: 'Great work' }, resolve),
    );
    expect(saved.notes).toBe('Great work');

    const on = next(parent, 'captions');
    teacher.emit('captions', { active: true });
    await on;
    const caption = next<{ text: string; name: string }>(parent, 'caption');
    teacher.emit('caption', { text: 'hello class', final: true });
    expect(await caption).toMatchObject({ text: 'hello class', name: 'Tess' });
    await tick();
    expect(saved.transcript).toEqual(['hello class']);
  });
});
