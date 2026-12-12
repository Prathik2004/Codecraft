import { useCallback, useEffect, useRef, useState } from 'react'
import { useDispatch, useStore } from 'react-redux'
import { io, type Socket } from 'socket.io-client'
import { api, type LiveIceServer } from '../store/api'
import { setSession } from '../store/auth-slice'
import type { AppDispatch } from '../store/store'
import type {
  ChatMessage,
  JoinResponse,
  MediaState,
  Participant,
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
  videoSender: RTCRtpSender | null
}

export type RoomStatus = 'idle' | 'connecting' | 'joined' | 'reconnecting' | 'ended' | 'replaced' | 'error'

interface Options {
  classId: string
  localStream: MediaStream | null
  fallbackIceServers: LiveIceServer[]
}

/**
 * Runs a live class: the Socket.IO signaling connection plus one RTCPeerConnection per person in the
 * room (a mesh, which is ideal for 1-on-1 and fine up to about four people).
 *
 * Negotiation follows the "perfect negotiation" pattern from the WebRTC spec authors: both sides may
 * send offers at any time, and when two offers cross, the "polite" side (whoever joined last) backs
 * down. That keeps the code the same for joining, reconnecting and starting a screen share.
 */
export function useLiveRoom({ classId, localStream, fallbackIceServers }: Options) {
  const store = useStore<AuthRoot>()
  const dispatch = useDispatch<AppDispatch>()
  const [status, setStatus] = useState<RoomStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [self, setSelf] = useState<Participant | null>(null)
  const [peers, setPeers] = useState<RemotePeer[]>([])
  const [chat, setChat] = useState<ChatMessage[]>([])
  const [recording, setRecording] = useState(false)
  const [whiteboardOps, setWhiteboardOps] = useState<WhiteboardOp[]>([])
  const whiteboardListeners = useRef(new Set<(op: WhiteboardOp) => void>())

  const socketRef = useRef<Socket | null>(null)
  const links = useRef(new Map<string, PeerLink>())
  const iceServers = useRef<LiveIceServer[]>(fallbackIceServers)
  const localStreamRef = useRef<MediaStream | null>(localStream)
  const outgoingVideo = useRef<MediaStreamTrack | null>(null)
  const mediaState = useRef<MediaState>({ audio: true, video: true, screen: false })

  useEffect(() => {
    localStreamRef.current = localStream
  }, [localStream])

  const updatePeer = useCallback((socketId: string, change: Partial<RemotePeer>) => {
    setPeers((current) =>
      current.map((peer) => (peer.socketId === socketId ? { ...peer, ...change } : peer)),
    )
  }, [])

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
      const link: PeerLink = { pc, polite, makingOffer: false, ignoreOffer: false, videoSender: null }
      links.current.set(remote.socketId, link)

      const stream = localStreamRef.current
      if (stream) {
        for (const track of stream.getAudioTracks()) pc.addTrack(track, stream)
        const video = outgoingVideo.current ?? stream.getVideoTracks()[0] ?? null
        if (video) link.videoSender = pc.addTrack(video, stream)
      }
      // Always be ready to receive both, even if this side has no camera or microphone.
      if (!stream?.getAudioTracks().length) pc.addTransceiver('audio', { direction: 'recvonly' })
      if (!link.videoSender) pc.addTransceiver('video', { direction: 'recvonly' })

      pc.onnegotiationneeded = async () => {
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
        { ...remote, stream: null, connection: 'new' },
      ])
      return link
    },
    [updatePeer],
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

  const join = useCallback(() => {
    if (socketRef.current) return
    setStatus('connecting')
    setError(null)
    let refreshedOnce = false

    const socket = io(liveSocketUrl, {
      path: '/socket.io',
      // Read the token on every (re)connect, so a renewed token is used after a network drop.
      auth: (callback) => callback({ token: store.getState().auth.accessToken }),
      transports: ['websocket', 'polling'],
      reconnectionDelayMax: 5_000,
    })
    socketRef.current = socket

    const sendJoin = () => {
      socket.emit('join', { classId }, (response: JoinResponse) => {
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
        setStatus('joined')
        socket.emit('media-state', mediaState.current)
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
      setStatus('reconnecting')
    })
    socket.on('disconnect', (reason) => {
      if (reason === 'io client disconnect') return
      closeAllLinks()
      setStatus((current) => (current === 'ended' || current === 'replaced' ? current : 'reconnecting'))
    })
    socket.on('peer-joined', (participant: Participant) => {
      createLink(participant, false)
    })
    socket.on('peer-left', ({ socketId }: { socketId: string }) => {
      closeLink(socketId)
      setPeers((current) => current.filter((peer) => peer.socketId !== socketId))
    })
    socket.on('peer-media', ({ socketId, media }: { socketId: string; media: MediaState }) => {
      updatePeer(socketId, { media })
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
  }, [classId, closeAllLinks, closeLink, createLink, dispatch, handleSignal, store, updatePeer])

  const leave = useCallback(() => {
    const socket = socketRef.current
    socketRef.current = null
    if (socket) {
      socket.emit('leave')
      socket.disconnect()
    }
    closeAllLinks()
  }, [closeAllLinks])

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

  const sendChat = useCallback(
    (text: string) =>
      new Promise<void>((resolve, reject) => {
        const socket = socketRef.current
        if (!socket) {
          reject(new Error('You are not connected to the class'))
          return
        }
        socket.timeout(8_000).emit('chat', { text }, (timeout: Error | null, response?: { ok: boolean; error?: string }) => {
          if (timeout) reject(new Error('Your message could not be sent. Check your connection.'))
          else if (!response?.ok) reject(new Error(response?.error ?? 'Your message could not be sent'))
          else resolve()
        })
      }),
    [],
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

  const announceRecording = useCallback((active: boolean) => {
    socketRef.current?.emit('recording', { active })
  }, [])

  const endClass = useCallback(() => {
    socketRef.current?.emit('end-class')
  }, [])

  return {
    status,
    error,
    self,
    peers,
    chat,
    recording,
    whiteboardOps,
    join,
    leave,
    endClass,
    setOutgoingVideo,
    publishMedia,
    sendChat,
    sendWhiteboard,
    onWhiteboard,
    announceRecording,
  }
}
