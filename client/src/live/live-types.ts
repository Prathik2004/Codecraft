import type { LiveIceServer, LiveRole } from '../store/api'

export interface MediaState {
  audio: boolean
  video: boolean
  screen: boolean
}

export interface Participant {
  socketId: string
  userId: string
  name: string
  role: LiveRole
  media: MediaState
}

export interface ChatMessage {
  id: string
  userId: string
  senderName: string
  role: LiveRole
  text: string
  sentAt: string
}

export type WhiteboardOp =
  | { type: 'stroke'; id: string; color: string; width: number; points: [number, number][] }
  | { type: 'clear' }

export type CodeMode = 'everyone' | 'student' | 'teacher'

export interface AgendaItem {
  id: string
  text: string
  done: boolean
}

export interface Presented {
  lessonId: string | null
  resourceId: string | null
}

export interface Caption {
  socketId: string
  name: string
  text: string
  final: boolean
  at: number
}

export interface JoinResponse {
  ok: boolean
  error?: string
  self?: Participant
  peers?: Participant[]
  iceServers?: LiveIceServer[]
  chat?: ChatMessage[]
  whiteboard?: WhiteboardOp[]
  recording?: boolean
  captions?: boolean
  code?: ArrayBuffer
  codeMode?: CodeMode
  agenda?: AgendaItem[]
  presented?: Presented
  notes?: string
}

export type ConnectionQuality = 'good' | 'fair' | 'poor' | 'unknown'

export interface RemotePeer extends Participant {
  stream: MediaStream | null
  connection: RTCPeerConnectionState | 'new'
  /** Only shown to the teacher: whether the student's class tab is in front. */
  focused: boolean
  quality: ConnectionQuality
  relayed: boolean
}
