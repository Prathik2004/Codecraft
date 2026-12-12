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

export interface JoinResponse {
  ok: boolean
  error?: string
  self?: Participant
  peers?: Participant[]
  iceServers?: LiveIceServer[]
  chat?: ChatMessage[]
  whiteboard?: WhiteboardOp[]
  recording?: boolean
}

export interface RemotePeer extends Participant {
  stream: MediaStream | null
  connection: RTCPeerConnectionState | 'new'
}
