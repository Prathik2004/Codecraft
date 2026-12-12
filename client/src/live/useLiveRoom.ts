import { useCallback, useEffect, useRef, useState } from 'react'
import { useDispatch, useStore } from 'react-redux'
import { io, type Socket } from 'socket.io-client'
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness'
import * as Y from 'yjs'
import { api, type LiveIceServer } from '../store/api'
import { setSession } from '../store/auth-slice'
import type { AppDispatch } from '../store/store'
import type {
  AgendaItem,
  Caption,
  ChatMessage,
  CodeMode,
  ConnectionQuality,
  JoinResponse,
  MediaState,
  Participant,
  Presented,
  RemotePeer,
  WhiteboardOp,
} from './live-types'
import { liveSocketUrl } from './live-url'

type AuthRoot = { auth: { accessToken: string | null } }

/** One WebRTC connection to one other person, with the state "perfect negotiation" needs. */
interface PeerLink {
  pc: RTCPeerConnection
  polite: boolean
  makingOffer: boolean
  ignoreOffer: boolean
  /** The newcomer waits for the first offer instead of sending its own, so two first offers never cross. */
  awaitingOffer: boolean
  videoSender: RTCRtpSender | null
  stats: { lost: number; received: number } | null
}

/** The shared code document and the cursors of the people editing it. */
export interface SharedCode {
  doc: Y.Doc
  awareness: Awareness
}

export type RoomStatus = 'idle' | 'connecting' | 'joined' | 'reconnecting' | 'ended' | 'replaced' | 'error'

interface Options {
  classId: string
  localStream: MediaStream | null
  fallbackIceServers: LiveIceServer[]
  observe: boolean
}

const REMOTE = 'remote'
const CAPTION_LIFETIME_MS = 6_000

function rate(value: number, fair: number, poor: number): ConnectionQuality {
  return value >= poor ? 'poor' : value >= fair ? 'fair' : 'good'
}

function worst(...values: ConnectionQuality[]): ConnectionQuality {
  for (const level of ['poor', 'fair', 'good'] as const) if (values.includes(level)) return level
  return 'unknown'
}

/**
 * Runs a live class: the Socket.IO signaling connection plus one RTCPeerConnection per person in the
 * room (a mesh, which is ideal for 1-on-1 and fine up to about four people), and the room's shared
 * tools: chat, whiteboard, a Yjs code document, agenda, captions and presence.
 *
 * Negotiation follows the "perfect negotiation" pattern from the WebRTC spec authors: both sides may
 * send offers at any time, and when two offers cross, the "polite" side (whoever joined last) backs
 * down. That keeps the code the same for joining, reconnecting and starting a screen share. The one
 * exception is the very first exchange: the newcomer lets the person already in the room offer first,
 * because two crossing first offers sometimes lost their network candidates and never connected.
 */
export function useLiveRoom({ classId, localStream, fallbackIceServers, observe }: Options) {
  const store = useStore<AuthRoot>()
  const dispatch = useDispatch<AppDispatch>()
  const [status, setStatus] = useState<RoomStatus>('idle')
  // How many times the first connection to the class server failed (shown as a hint after a few).
  const [connectFailures, setConnectFailures] = useState(0)
  const everJoined = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [self, setSelf] = useState<Participant | null>(null)
  const [peers, setPeers] = useState<RemotePeer[]>([])
  const [chat, setChat] = useState<ChatMessage[]>([])
  const [recording, setRecording] = useState(false)
  const [captionsOn, setCaptionsOn] = useState(false)
  const [captions, setCaptions] = useState<Caption[]>([])
  // Emoji reactions on screen right now, by whose tile they belong to ('self' for your own).
  const [reactions, setReactions] = useState<{ id: number; socketId: string; emoji: string }[]>([])
  const reactionId = useRef(0)
  const showReaction = useCallback((socketId: string, emoji: string) => {
    const id = ++reactionId.current
    setReactions((current) => [...current.filter((item) => item.socketId !== socketId), { id, socketId, emoji }])
    window.setTimeout(() => setReactions((current) => current.filter((item) => item.id !== id)), 2_600)
  }, [])
  const [whiteboardOps, setWhiteboardOps] = useState<WhiteboardOp[]>([])
  const [sharedCode, setSharedCode] = useState<SharedCode | null>(null)
  const [codeMode, setCodeMode] = useState<CodeMode>('everyone')
  const [controlRequest, setControlRequest] = useState<string | null>(null)
  const [roomNotice, setRoomNotice] = useState<string | null>(null)
  const [agenda, setAgenda] = useState<AgendaItem[]>([])
  const [presented, setPresented] = useState<Presented>({ lessonId: null, resourceId: null })
  const [initialNotes, setInitialNotes] = useState('')
  const [ownQuality, setOwnQuality] = useState<ConnectionQuality>('unknown')
  const [runSignal, setRunSignal] = useState<{ by: string; at: number } | null>(null)
  const whiteboardListeners = useRef(new Set<(op: WhiteboardOp) => void>())

  const socketRef = useRef<Socket | null>(null)
  const links = useRef(new Map<string, PeerLink>())
  const iceServers = useRef<LiveIceServer[]>(fallbackIceServers)
  const localStreamRef = useRef<MediaStream | null>(localStream)
  const outgoingVideo = useRef<MediaStreamTrack | null>(null)
  const mediaState = useRef<MediaState>({ audio: true, video: true, screen: false })
  const sharedCodeRef = useRef<SharedCode | null>(null)

  useEffect(() => {
    localStreamRef.current = localStream
  }, [localStream])

  const updatePeer = useCallback((socketId: string, change: Partial<RemotePeer>) => {
    setPeers((current) =>
      current.map((peer) => (peer.socketId === socketId ? { ...peer, ...change } : peer)),
    )
  }, [])

  // ---- Shared code document
  const disposeSharedCode = useCallback(() => {
    const current = sharedCodeRef.current
    if (!current) return
    removeAwarenessStates(current.awareness, [current.doc.clientID], 'local')
    current.awareness.destroy()
    current.doc.destroy()
    sharedCodeRef.current = null
    setSharedCode(null)
  }, [])

  const createSharedCode = useCallback(
    (state: Uint8Array | null, name: string) => {
      disposeSharedCode()
      const doc = new Y.Doc()
      if (state) Y.applyUpdate(doc, state, REMOTE)
      const awareness = new Awareness(doc)
      awareness.setLocalStateField('user', {
        name,
        color: name.length % 2 ? '#1985a1' : '#d6336c',
      })
      doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin !== REMOTE) socketRef.current?.emit('code-update', update)
      })
      awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        if (origin === REMOTE) return
        const changed = [...added, ...updated, ...removed]
        socketRef.current?.emit('code-awareness', encodeAwarenessUpdate(awareness, changed))
      })
      const created = { doc, awareness }
      sharedCodeRef.current = created
      setSharedCode(created)
    },
    [disposeSharedCode],
  )

  // ---- Peer connections
  const closeLink = useCallback((socketId: string) => {
    const link = links.current.get(socketId)
    if (link) {
      link.pc.ontrack = null
      link.pc.onicecandidate = null
      link.pc.onnegotiationneeded = null
      link.pc.onconnectionstatechange = null
      link.pc.close()
      links.current.delete(socketId)
    }
  }, [])

  const closeAllLinks = useCallback(() => {
    for (const socketId of [...links.current.keys()]) closeLink(socketId)
    setPeers([])
  }, [closeLink])

  const createLink = useCallback(
    (remote: Participant, polite: boolean): PeerLink => {
      const existing = links.current.get(remote.socketId)
      if (existing) return existing
      const socket = socketRef.current
      const pc = new RTCPeerConnection({ iceServers: iceServers.current })
      const link: PeerLink = {
        pc,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        awaitingOffer: polite,
        videoSender: null,
        stats: null,
      }
      links.current.set(remote.socketId, link)

      // Someone watching quietly sends nothing, but still receives everyone's audio and video.
      const stream = observe ? null : localStreamRef.current
      if (stream) {
        for (const track of stream.getAudioTracks()) pc.addTrack(track, stream)
        const video = outgoingVideo.current ?? stream.getVideoTracks()[0] ?? null
        if (video) link.videoSender = pc.addTrack(video, stream)
      }
      // No receive-only slots are added here: whoever has a camera or microphone offers it, and the
      // other side's answer receives it. Extra empty slots made a quiet watcher renegotiate forever.

      const negotiate = async () => {
        if (link.awaitingOffer || pc.signalingState === 'closed') return
        try {
          link.makingOffer = true
          await pc.setLocalDescription()
          socket?.emit('signal', { to: remote.socketId, description: pc.localDescription })
        } catch (cause) {
          console.warn('Live class: could not create an offer', cause)
        } finally {
          link.makingOffer = false
        }
      }
      pc.onnegotiationneeded = () => void negotiate()
      // If the other person has nothing to send (no camera or microphone), no offer will come: offer ourselves.
      if (link.awaitingOffer) {
        window.setTimeout(() => {
          if (!link.awaitingOffer || links.current.get(remote.socketId) !== link) return
          link.awaitingOffer = false
          if (pc.signalingState === 'stable' && !pc.remoteDescription) void negotiate()
        }, 2500)
      }
      pc.onicecandidate = ({ candidate }) => {
        if (candidate) socket?.emit('signal', { to: remote.socketId, candidate })
      }
      pc.ontrack = ({ track, streams }) => {
        const remoteStream = streams[0] ?? new MediaStream([track])
        updatePeer(remote.socketId, { stream: remoteStream })
      }
      pc.onconnectionstatechange = () => {
        updatePeer(remote.socketId, { connection: pc.connectionState })
        // A changed network (Wi-Fi to mobile data, for example) is recovered with an ICE restart.
        if (pc.connectionState === 'failed') pc.restartIce()
      }

      setPeers((current) => [
        ...current.filter((peer) => peer.socketId !== remote.socketId),
        { ...remote, stream: null, connection: 'new', focused: true, quality: 'unknown', relayed: false },
      ])
      return link
    },
    [observe, updatePeer],
  )

  const handleSignal = useCallback(
    async (message: {
      from: string
      description?: RTCSessionDescriptionInit | null
      candidate?: RTCIceCandidateInit | null
    }) => {
      let link = links.current.get(message.from)
      // An offer can arrive before our join confirmation lists this person; we are the newcomer, so polite.
      link ??= createLink(
        {
          socketId: message.from,
          userId: '',
          name: '',
          role: 'TEACHER',
          media: { audio: true, video: true, screen: false },
        },
        true,
      )
      const { pc } = link
      try {
        if (message.description) {
          const description = message.description
          const offerCollision =
            description.type === 'offer' && (link.makingOffer || pc.signalingState !== 'stable')
          link.ignoreOffer = !link.polite && offerCollision
          if (link.ignoreOffer) return
          await pc.setRemoteDescription(description)
          if (description.type === 'offer') {
            await pc.setLocalDescription()
            socketRef.current?.emit('signal', { to: message.from, description: pc.localDescription })
            if (link.awaitingOffer) {
              link.awaitingOffer = false
              // A track the answer could not carry (added while we waited) is offered now.
              const unsent = pc
                .getTransceivers()
                .some((t) => t.sender.track && !(t.currentDirection ?? '').includes('send'))
              if (unsent) pc.dispatchEvent(new Event('negotiationneeded'))
            }
          }
        } else if (message.candidate) {
          try {
            await pc.addIceCandidate(message.candidate)
          } catch (cause) {
            if (!link.ignoreOffer) throw cause
          }
        }
      } catch (cause) {
        console.warn('Live class: signaling error', cause)
      }
    },
    [createLink],
  )

  // ---- Connection quality: read WebRTC statistics every few seconds.
  useEffect(() => {
    if (status !== 'joined') return
    const timer = window.setInterval(() => {
      const ownLevels: ConnectionQuality[] = []
      void Promise.all(
        [...links.current.entries()].map(async ([socketId, link]) => {
          if (link.pc.connectionState !== 'connected') return
          const report = await link.pc.getStats()
          let rtt = 0
          let outgoingKbps = Infinity
          let relayed = false
          let lost = 0
          let received = 0
          let remoteLoss = 0
          report.forEach((entry: RTCStats & Record<string, unknown>) => {
            if (entry.type === 'candidate-pair' && entry.nominated && entry.state === 'succeeded') {
              rtt = Number(entry.currentRoundTripTime ?? 0)
              if (typeof entry.availableOutgoingBitrate === 'number') outgoingKbps = entry.availableOutgoingBitrate / 1000
              const local = report.get(String(entry.localCandidateId)) as Record<string, unknown> | undefined
              const remote = report.get(String(entry.remoteCandidateId)) as Record<string, unknown> | undefined
              relayed = local?.candidateType === 'relay' || remote?.candidateType === 'relay'
            }
            if (entry.type === 'inbound-rtp' && entry.kind === 'video') {
              lost += Number(entry.packetsLost ?? 0)
              received += Number(entry.packetsReceived ?? 0)
            }
            if (entry.type === 'remote-inbound-rtp' && entry.kind === 'video') {
              remoteLoss = Math.max(remoteLoss, Number(entry.fractionLost ?? 0))
            }
          })
          // Loss in the last few seconds, not since the call started.
          const previous = link.stats
          link.stats = { lost, received }
          const deltaLost = previous ? lost - previous.lost : 0
          const deltaReceived = previous ? received - previous.received : 0
          const lossRate = deltaLost + deltaReceived > 0 ? deltaLost / (deltaLost + deltaReceived) : 0
          const incoming = worst(rate(rtt, 0.25, 0.5), rate(lossRate, 0.03, 0.08))
          updatePeer(socketId, { quality: incoming, relayed })
          if (!observe) {
            ownLevels.push(worst(rate(remoteLoss, 0.03, 0.08), outgoingKbps < 150 ? 'poor' : outgoingKbps < 400 ? 'fair' : 'good'))
          }
        }),
      ).then(() => {
        setOwnQuality(navigator.onLine === false ? 'poor' : ownLevels.length ? worst(...ownLevels) : 'unknown')
      })
    }, 3_000)
    return () => window.clearInterval(timer)
  }, [observe, status, updatePeer])

  // Captions disappear a few seconds after the speaker stops.
  useEffect(() => {
    if (!captions.length) return
    const timer = window.setTimeout(() => {
      setCaptions((current) => current.filter((caption) => Date.now() - caption.at < CAPTION_LIFETIME_MS))
    }, 1_000)
    return () => window.clearTimeout(timer)
  }, [captions])

  const join = useCallback(() => {
    if (socketRef.current) return
    setStatus('connecting')
    setError(null)
    let refreshedOnce = false

    const socket = io(liveSocketUrl, {
      path: '/socket.io',
      // Socket.IO's usual "/socket.io/?…" (with the slash): nginx's `location /socket.io/` answers
      // "/socket.io?…" with a 301 redirect, which the polling transport can't follow. The server
      // accepts both forms.
      // Read the token on every (re)connect, so a renewed token is used after a network drop.
      auth: (callback) => callback({ token: store.getState().auth.accessToken }),
      // Start with plain HTTP requests and upgrade to a WebSocket when the path allows it. Starting
      // with a WebSocket alone never connected behind a proxy without WebSocket support.
      transports: ['polling', 'websocket'],
      tryAllTransports: true,
      reconnectionDelayMax: 5_000,
    })
    socketRef.current = socket

    const sendJoin = () => {
      socket.emit('join', { classId, observe }, (response: JoinResponse) => {
        if (!response.ok || !response.self) {
          setStatus('error')
          setError(response.error ?? 'Unable to join the class')
          socket.disconnect()
          return
        }
        if (response.iceServers?.length) iceServers.current = response.iceServers
        setSelf(response.self)
        setChat(response.chat ?? [])
        setWhiteboardOps(response.whiteboard ?? [])
        setRecording(Boolean(response.recording))
        setCaptionsOn(Boolean(response.captions))
        setCodeMode(response.codeMode ?? 'everyone')
        setAgenda(response.agenda ?? [])
        setPresented(response.presented ?? { lessonId: null, resourceId: null })
        if (response.notes !== undefined) setInitialNotes(response.notes)
        createSharedCode(response.code ? new Uint8Array(response.code) : null, response.self.name)
        everJoined.current = true
        setConnectFailures(0)
        setStatus('joined')
        if (!observe) socket.emit('media-state', mediaState.current)
        for (const peer of response.peers ?? []) {
          const link = links.current.get(peer.socketId)
          if (link) updatePeer(peer.socketId, { ...peer })
          else createLink(peer, true)
        }
      })
    }

    socket.on('connect', () => {
      // After a reconnect every old WebRTC connection is stale: start them again from scratch.
      closeAllLinks()
      sendJoin()
    })
    socket.on('connect_error', (cause: Error) => {
      if (cause.message === 'unauthorized' && !refreshedOnce) {
        refreshedOnce = true
        void dispatch(api.endpoints.refreshSession.initiate())
          .unwrap()
          .then((session) => {
            dispatch(setSession(session))
            socket.connect()
          })
          .catch(() => {
            setStatus('error')
            setError('Your session has expired. Sign in again to join the class.')
          })
        return
      }
      if (cause.message === 'unauthorized') {
        setStatus('error')
        setError('Your session has expired. Sign in again to join the class.')
        return
      }
      console.warn('Live class: could not reach the class server', cause.message)
      // Before the first join, keep saying "connecting" (with a hint) rather than "reconnecting".
      if (!everJoined.current) {
        setConnectFailures((count) => count + 1)
        return
      }
      setStatus('reconnecting')
    })
    socket.on('disconnect', (reason) => {
      if (reason === 'io client disconnect') return
      closeAllLinks()
      setStatus((current) => (current === 'ended' || current === 'replaced' ? current : 'reconnecting'))
    })
    socket.on('peer-joined', (participant: Participant) => {
      createLink(participant, false)
      // Show the newcomer where everyone's cursor is.
      const code = sharedCodeRef.current
      if (code) socket.emit('code-awareness', encodeAwarenessUpdate(code.awareness, [code.doc.clientID]))
    })
    socket.on('peer-left', ({ socketId }: { socketId: string }) => {
      closeLink(socketId)
      setPeers((current) => current.filter((peer) => peer.socketId !== socketId))
    })
    socket.on('peer-media', ({ socketId, media }: { socketId: string; media: MediaState }) => {
      updatePeer(socketId, { media })
    })
    socket.on('peer-focus', ({ socketId, visible }: { socketId: string; visible: boolean }) => {
      updatePeer(socketId, { focused: visible })
    })
    socket.on('peer-reaction', ({ socketId, emoji }: { socketId: string; emoji: string }) => {
      if (typeof socketId === 'string' && typeof emoji === 'string') showReaction(socketId, emoji)
    })
    socket.on('signal', (message) => {
      void handleSignal(message)
    })
    socket.on('chat', (message: ChatMessage) => {
      setChat((current) => [...current, message].slice(-200))
    })
    socket.on('whiteboard', (op: WhiteboardOp) => {
      setWhiteboardOps((current) => (op.type === 'clear' ? [] : [...current, op]))
      for (const listener of whiteboardListeners.current) listener(op)
    })
    socket.on('code-update', (update: ArrayBuffer) => {
      const code = sharedCodeRef.current
      if (code) Y.applyUpdate(code.doc, new Uint8Array(update), REMOTE)
    })
    socket.on('code-reset', (state: ArrayBuffer) => {
      const code = sharedCodeRef.current
      const name = code?.awareness.getLocalState()?.user?.name ?? ''
      createSharedCode(new Uint8Array(state), String(name))
      setRoomNotice('The editor is locked right now, so your change was undone.')
    })
    socket.on('code-too-long', () => setRoomNotice('The code is too long to share. Remove some lines.'))
    socket.on('code-awareness', (update: ArrayBuffer) => {
      const code = sharedCodeRef.current
      if (code) applyAwarenessUpdate(code.awareness, new Uint8Array(update), REMOTE)
    })
    socket.on('code-mode', ({ mode, by }: { mode: CodeMode; by?: string }) => {
      setCodeMode(mode)
      setControlRequest(null)
      if (by) {
        setRoomNotice(
          mode === 'everyone'
            ? `${by} opened the editor to everyone.`
            : mode === 'student'
              ? `${by} locked the editor for the student.`
              : `${by} handed the editor to the teacher.`,
        )
      }
    })
    socket.on('code-control-requested', ({ by }: { by: string }) => setControlRequest(by))
    socket.on('code-control-declined', ({ by }: { by: string }) => setRoomNotice(`${by} wants to keep typing for now.`))
    socket.on('code-run', (signal: { by: string; at: number }) => setRunSignal(signal))
    socket.on('agenda', (items: AgendaItem[]) => setAgenda(items))
    socket.on('present', (value: Presented) => setPresented(value))
    socket.on('captions', ({ active, by }: { active: boolean; by?: string }) => {
      setCaptionsOn(active)
      if (by) setRoomNotice(active ? `${by} turned on captions.` : `${by} turned off captions.`)
      if (!active) setCaptions([])
    })
    socket.on('caption', (caption: Omit<Caption, 'at'>) => {
      setCaptions((current) => [
        ...current.filter((item) => !(item.socketId === caption.socketId && !item.final)),
        { ...caption, at: Date.now() },
      ].slice(-4))
    })
    socket.on('recording', ({ active }: { active: boolean }) => setRecording(active))
    socket.on('class-ended', () => {
      setStatus('ended')
      closeAllLinks()
      socket.disconnect()
    })
    socket.on('replaced', () => {
      setStatus('replaced')
      closeAllLinks()
      socket.disconnect()
    })
  }, [classId, closeAllLinks, closeLink, createLink, createSharedCode, dispatch, handleSignal, observe, showReaction, store, updatePeer])

  const leave = useCallback(() => {
    const socket = socketRef.current
    socketRef.current = null
    if (socket) {
      socket.emit('leave')
      socket.disconnect()
    }
    closeAllLinks()
    disposeSharedCode()
  }, [closeAllLinks, disposeSharedCode])

  useEffect(() => leave, [leave])

  /** Sends a different video track (camera or screen) to everyone without renegotiating. */
  const setOutgoingVideo = useCallback(async (track: MediaStreamTrack | null) => {
    outgoingVideo.current = track
    await Promise.all(
      [...links.current.values()].map(async (link) => {
        if (link.videoSender) {
          await link.videoSender.replaceTrack(track)
        } else if (track && localStreamRef.current) {
          link.videoSender = link.pc.addTrack(track, localStreamRef.current)
        }
      }),
    )
  }, [])

  const publishMedia = useCallback((media: MediaState) => {
    mediaState.current = media
    socketRef.current?.emit('media-state', media)
  }, [])

  const emitWithAck = useCallback(
    (event: string, payload: unknown, failure: string) =>
      new Promise<void>((resolve, reject) => {
        const socket = socketRef.current
        if (!socket) {
          reject(new Error('You are not connected to the class'))
          return
        }
        socket.timeout(8_000).emit(event, payload, (timeout: Error | null, response?: { ok: boolean; error?: string }) => {
          if (timeout) reject(new Error(`${failure} Check your connection.`))
          else if (!response?.ok) reject(new Error(response?.error ?? failure))
          else resolve()
        })
      }),
    [],
  )

  const sendChat = useCallback(
    (text: string) => emitWithAck('chat', { text }, 'Your message could not be sent.'),
    [emitWithAck],
  )

  const sendWhiteboard = useCallback((op: WhiteboardOp) => {
    setWhiteboardOps((current) => (op.type === 'clear' ? [] : [...current, op]))
    socketRef.current?.emit('whiteboard', op)
  }, [])

  const onWhiteboard = useCallback((listener: (op: WhiteboardOp) => void) => {
    whiteboardListeners.current.add(listener)
    return () => {
      whiteboardListeners.current.delete(listener)
    }
  }, [])

  const emit = useCallback((event: string, payload?: unknown) => {
    socketRef.current?.emit(event, payload)
  }, [])

  const saveAgenda = useCallback(
    (items: AgendaItem[]) => {
      setAgenda(items)
      return emitWithAck('agenda', { items }, 'The agenda could not be saved.')
    },
    [emitWithAck],
  )

  const saveNotes = useCallback(
    (text: string) => emitWithAck('notes', { text }, 'Your notes could not be saved.'),
    [emitWithAck],
  )

  const present = useCallback((value: Presented) => {
    setPresented(value)
    socketRef.current?.emit('present', value)
  }, [])

  const sendCaption = useCallback((text: string, final: boolean) => {
    socketRef.current?.emit('caption', { text, final })
  }, [])

  return {
    status,
    connectFailures,
    error,
    self,
    peers,
    chat,
    recording,
    captionsOn,
    captions,
    whiteboardOps,
    sharedCode,
    codeMode,
    controlRequest,
    roomNotice,
    agenda,
    presented,
    initialNotes,
    ownQuality,
    runSignal,
    join,
    leave,
    endClass: useCallback(() => emit('end-class'), [emit]),
    setOutgoingVideo,
    publishMedia,
    sendChat,
    sendWhiteboard,
    onWhiteboard,
    announceRecording: useCallback((active: boolean) => emit('recording', { active }), [emit]),
    setCodeMode: useCallback((mode: CodeMode) => emit('code-mode', { mode }), [emit]),
    requestControl: useCallback(() => emit('code-request-control'), [emit]),
    declineControl: useCallback(() => {
      setControlRequest(null)
      emit('code-control-declined')
    }, [emit]),
    runCodeForEveryone: useCallback(() => emit('code-run'), [emit]),
    saveAgenda,
    saveNotes,
    present,
    setCaptionsActive: useCallback((active: boolean) => emit('captions', { active }), [emit]),
    sendCaption,
    sendFocus: useCallback((visible: boolean) => emit('focus', { visible }), [emit]),
    reactions,
    /** Shows a reaction on your own tile and sends it to everyone else. */
    sendReaction: useCallback(
      (emoji: string) => {
        showReaction('self', emoji)
        emit('reaction', { emoji })
      },
      [emit, showReaction],
    ),
    clearNotice: useCallback(() => setRoomNotice(null), []),
  }
}
