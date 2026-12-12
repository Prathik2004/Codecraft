import {
  Circle,
  Mic,
  MicOff,
  MessageSquare,
  MonitorUp,
  PenLine,
  PhoneOff,
  Send,
  Video,
  VideoOff,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { PageSkeleton } from '../components/Skeleton'
import { getErrorMessage } from '../lib/api-error'
import type { ChatMessage, RemotePeer } from '../live/live-types'
import {
  downloadRecording,
  isRecordingSupported,
  startClassRecording,
  type ClassRecorder,
} from '../live/recorder'
import { useLiveRoom } from '../live/useLiveRoom'
import { Whiteboard } from '../live/Whiteboard'
import {
  useGetLiveClassQuery,
  useLazyGetLiveAttendanceQuery,
  useUpdateClassMutation,
  type LiveClassInfo,
} from '../store/api'
import '../LiveClass.css'

type MediaError = 'denied' | 'missing' | 'unsupported' | null

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function StreamVideo({ stream, muted, mirrored, label }: { stream: MediaStream | null; muted?: boolean; mirrored?: boolean; label: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (video.srcObject !== stream) video.srcObject = stream
    if (stream) void video.play().catch(() => undefined)
  }, [stream])
  return (
    <video
      ref={ref}
      className={`live-video${mirrored ? ' is-mirrored' : ''}`}
      autoPlay
      playsInline
      muted={muted}
      aria-label={label}
    />
  )
}

/** Asks for the camera and microphone, falling back to just one of them when the other is missing. */
async function openLocalMedia(): Promise<{ stream: MediaStream | null; error: MediaError }> {
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, error: 'unsupported' }
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } }
  try {
    return { stream: await navigator.mediaDevices.getUserMedia({ audio, video }), error: null }
  } catch (cause) {
    const name = cause instanceof DOMException ? cause.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') return { stream: null, error: 'denied' }
    for (const constraints of [{ audio }, { video }]) {
      try {
        return { stream: await navigator.mediaDevices.getUserMedia(constraints), error: 'missing' }
      } catch {
        // Try the next combination.
      }
    }
    return { stream: null, error: 'missing' }
  }
}

const MEDIA_MESSAGES: Record<Exclude<MediaError, null>, string> = {
  denied: 'Camera and microphone are blocked. Allow them in your browser’s address bar, then reload this page.',
  missing: 'We couldn’t find both a camera and a microphone. You can still join with what is available.',
  unsupported: 'This browser can’t make video calls. Use a recent Chrome, Edge, Firefox or Safari.',
}

export function LiveClassPage({ role }: { role: 'TEACHER' | 'PARENT' }) {
  const { classId = '' } = useParams()
  const info = useGetLiveClassQuery(classId, { skip: !classId })
  const portalPath = role === 'TEACHER' ? '/teacher' : '/parent'

  if (info.isLoading) return <PageSkeleton label="Opening your class room" />
  if (info.error || !info.data) {
    return (
      <div className="live-page live-message-page">
        <h1>We couldn’t open this class</h1>
        <p>{getErrorMessage(info.error, 'The class was not found, or it isn’t one of yours.')}</p>
        <Link className="live-button" to={portalPath}>Back to your portal</Link>
      </div>
    )
  }
  return <LiveClass classId={classId} info={info.data} portalPath={portalPath} onRefresh={() => void info.refetch()} />
}

function LiveClass({ classId, info, portalPath, onRefresh }: { classId: string; info: LiveClassInfo; portalPath: string; onRefresh: () => void }) {
  const navigate = useNavigate()
  const isTeacher = info.role === 'TEACHER'
  const otherName = isTeacher ? info.studentName : info.teacherName
  const title = info.classSession.title || info.classSession.courseTitle || 'Live class'

  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [mediaError, setMediaError] = useState<MediaError>(null)
  const [mediaLoading, setMediaLoading] = useState(true)
  const [micOn, setMicOn] = useState(true)
  const [cameraOn, setCameraOn] = useState(true)
  const [screenTrack, setScreenTrack] = useState<MediaStreamTrack | null>(null)
  // The chat starts open on wide screens and closed on phones, where the video needs the room.
  const [panel, setPanel] = useState<'chat' | null>(() => (window.matchMedia('(min-width: 861px)').matches ? 'chat' : null))
  const [whiteboardOpen, setWhiteboardOpen] = useState(false)
  // Messages from before you opened the page are history, not new.
  const [chatSeenAt, setChatSeenAt] = useState(() => new Date().toISOString())
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [finished, setFinished] = useState<'left' | 'ended' | null>(null)
  const [recordingNotice, setRecordingNotice] = useState<string | null>(null)
  const recorderRef = useRef<ClassRecorder | null>(null)
  const [isRecording, setIsRecording] = useState(false)

  const room = useLiveRoom({ classId, localStream, fallbackIceServers: info.iceServers })
  const { publishMedia, setOutgoingVideo } = room

  useEffect(() => {
    let active = true
    let opened: MediaStream | null = null
    void openLocalMedia().then(({ stream, error }) => {
      if (!active) {
        stream?.getTracks().forEach((track) => track.stop())
        return
      }
      opened = stream
      setLocalStream(stream)
      setMediaError(error)
      setCameraOn(Boolean(stream?.getVideoTracks().length))
      setMicOn(Boolean(stream?.getAudioTracks().length))
      setMediaLoading(false)
    })
    return () => {
      active = false
      opened?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  const stopLocalMedia = useCallback(() => {
    localStream?.getTracks().forEach((track) => track.stop())
    screenTrack?.stop()
  }, [localStream, screenTrack])

  useEffect(() => {
    publishMedia({ audio: micOn, video: cameraOn, screen: Boolean(screenTrack) })
  }, [cameraOn, micOn, publishMedia, screenTrack])

  const toggleMic = () => {
    const next = !micOn
    localStream?.getAudioTracks().forEach((track) => { track.enabled = next })
    setMicOn(next)
  }

  const toggleCamera = () => {
    const next = !cameraOn
    localStream?.getVideoTracks().forEach((track) => { track.enabled = next })
    setCameraOn(next)
  }

  const stopScreenShare = useCallback(async () => {
    screenTrack?.stop()
    setScreenTrack(null)
    await setOutgoingVideo(localStream?.getVideoTracks()[0] ?? null)
  }, [localStream, screenTrack, setOutgoingVideo])

  const startScreenShare = async () => {
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false })
      const track = display.getVideoTracks()[0]
      if (!track) return
      track.contentHint = 'detail'
      // The browser's own "Stop sharing" button ends the track; switch back to the camera then.
      track.addEventListener('ended', () => {
        setScreenTrack(null)
        void setOutgoingVideo(localStream?.getVideoTracks()[0] ?? null)
      })
      setScreenTrack(track)
      await setOutgoingVideo(track)
    } catch {
      // The person closed the picker without choosing a screen.
    }
  }

  const peer: RemotePeer | undefined = room.peers[0]
  const ownVideoStream = useMemo(() => {
    if (screenTrack) return new MediaStream([screenTrack])
    return localStream
  }, [localStream, screenTrack])

  // What the recording should capture: everyone's video and voice.
  const recordingStreams = useRef<MediaStream[]>([])
  const ownRecordingStream = useMemo(() => {
    if (!localStream) return null
    const video = screenTrack ?? localStream.getVideoTracks()[0]
    return new MediaStream([...(video ? [video] : []), ...localStream.getAudioTracks()])
  }, [localStream, screenTrack])
  useEffect(() => {
    recordingStreams.current = [
      ...room.peers.map((remote) => remote.stream).filter((stream): stream is MediaStream => Boolean(stream)),
      ...(ownRecordingStream ? [ownRecordingStream] : []),
    ]
  }, [ownRecordingStream, room.peers])

  const stopRecording = useCallback(async () => {
    const recorder = recorderRef.current
    if (!recorder) return
    recorderRef.current = null
    setIsRecording(false)
    room.announceRecording(false)
    const blob = await recorder.stop()
    downloadRecording(blob, `${title}-${info.classSession.scheduledAt.slice(0, 10)}`)
    setRecordingNotice('Recording saved to your downloads.')
  }, [info.classSession.scheduledAt, room, title])

  const startRecording = () => {
    try {
      recorderRef.current = startClassRecording(() => recordingStreams.current)
      setIsRecording(true)
      setRecordingNotice(null)
      room.announceRecording(true)
    } catch (cause) {
      setRecordingNotice(cause instanceof Error ? cause.message : 'Recording could not start')
    }
  }

  // Chat: count messages that arrive while the chat panel is closed.
  const unreadChat = panel === 'chat' ? 0 : room.chat.filter((message) => message.sentAt > chatSeenAt).length
  const toggleChat = () => {
    setChatSeenAt(room.chat.at(-1)?.sentAt ?? chatSeenAt)
    setPanel((open) => (open === 'chat' ? null : 'chat'))
  }

  // The teacher ended the class for everyone.
  const endedByTeacher = room.status === 'ended' && !isTeacher
  useEffect(() => {
    if (endedByTeacher) stopLocalMedia()
  }, [endedByTeacher, stopLocalMedia])

  // Warn before closing the tab mid-class.
  useEffect(() => {
    if (room.status !== 'joined') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [room.status])

  const leaveClass = async () => {
    await stopRecording()
    room.leave()
    stopLocalMedia()
    setFinished('left')
  }

  const endClass = async () => {
    setConfirmEnd(false)
    await stopRecording()
    room.endClass()
    room.leave()
    stopLocalMedia()
    setFinished('ended')
  }

  if (finished === 'ended' && isTeacher) {
    return <TeacherWrapUp classId={classId} info={info} onDone={() => navigate(portalPath)} />
  }
  if (finished || endedByTeacher) {
    return (
      <div className="live-page live-message-page">
        <h1>{endedByTeacher ? `${info.teacherName} ended the class` : 'You left the class'}</h1>
        <p>{endedByTeacher ? 'Thanks for joining. See you next time!' : 'You can rejoin while the class is still running.'}</p>
        <div className="live-actions-row">
          {!endedByTeacher && (
            <button type="button" className="live-button" onClick={() => window.location.reload()}>Rejoin class</button>
          )}
          <Link className="live-button live-button-quiet" to={portalPath}>Back to your portal</Link>
        </div>
        {recordingNotice && <p className="live-notice">{recordingNotice}</p>}
      </div>
    )
  }
  if (room.status === 'replaced') {
    return (
      <div className="live-page live-message-page">
        <h1>You joined from another tab or device</h1>
        <p>This window was disconnected so you only appear once in the class.</p>
        <Link className="live-button" to={portalPath}>Back to your portal</Link>
      </div>
    )
  }

  // ---- Lobby: check your camera before joining.
  if (room.status === 'idle' || room.status === 'error') {
    return (
      <div className="live-page live-lobby">
        <section className="live-lobby-preview">
          <div className="live-preview-frame">
            {localStream && cameraOn ? (
              <StreamVideo stream={localStream} muted mirrored label="Your camera preview" />
            ) : (
              <div className="live-avatar" aria-hidden="true">{mediaLoading ? '…' : 'You'}</div>
            )}
            <div className="live-preview-controls">
              <button type="button" className={`live-round${micOn ? '' : ' is-off'}`} onClick={toggleMic} disabled={!localStream?.getAudioTracks().length} aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'} title={micOn ? 'Mute microphone' : 'Unmute microphone'}>
                {micOn ? <Mic size={18} /> : <MicOff size={18} />}
              </button>
              <button type="button" className={`live-round${cameraOn ? '' : ' is-off'}`} onClick={toggleCamera} disabled={!localStream?.getVideoTracks().length} aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'} title={cameraOn ? 'Turn camera off' : 'Turn camera on'}>
                {cameraOn ? <Video size={18} /> : <VideoOff size={18} />}
              </button>
            </div>
          </div>
          {mediaError && <p className="live-warning" role="status">{MEDIA_MESSAGES[mediaError]}</p>}
        </section>
        <section className="live-lobby-details">
          <span className="live-eyebrow">{info.classSession.number ? `Class ${info.classSession.number}` : 'Live class'}</span>
          <h1>{title}</h1>
          <p>
            {formatDateTime(info.classSession.scheduledAt)} · {info.classSession.durationMinutes} min
            <br />
            With {otherName}
          </p>
          {room.error && <p className="live-error" role="alert">{room.error}</p>}
          {info.classSession.status !== 'SCHEDULED' ? (
            <p className="live-warning">This class is {info.classSession.status.toLowerCase()}, so the room is closed.</p>
          ) : info.isOpen ? (
            <button type="button" className="live-button live-button-large" disabled={mediaLoading} onClick={room.join}>
              {mediaLoading ? 'Checking your camera…' : 'Join class'}
            </button>
          ) : !info.hasEnded ? (
            <>
              <p className="live-warning">The room opens at {formatTime(info.opensAt)}, 30 minutes before the class.</p>
              <button type="button" className="live-button live-button-quiet" onClick={onRefresh}>Check again</button>
            </>
          ) : (
            <p className="live-warning">This class has ended.</p>
          )}
          <Link className="live-link" to={portalPath}>Back to your portal</Link>
          <p className="live-fineprint">Video goes directly between your browser and {otherName}’s, encrypted end to end.</p>
        </section>
      </div>
    )
  }

  // ---- The class room.
  const peerName = peer?.name || otherName
  const peerConnecting = peer && peer.connection !== 'connected'
  return (
    <div className="live-page live-room">
      <header className="live-room-header">
        <div>
          <strong>{title}</strong>
          <span>With {otherName}</span>
        </div>
        <div className="live-header-status">
          {room.recording && <span className="live-recording-badge"><Circle size={10} fill="currentColor" /> Recording</span>}
          {room.status === 'reconnecting' && <span className="live-chip live-chip-warn">Reconnecting…</span>}
        </div>
      </header>

      <div className={`live-room-body${panel ? ' has-panel' : ''}`}>
        <main className="live-stage">
          {whiteboardOpen ? (
            <Whiteboard ops={room.whiteboardOps} canClear={isTeacher} onDraw={room.sendWhiteboard} subscribe={room.onWhiteboard} />
          ) : peer ? (
            <div className="live-remote">
              {peer.stream && (peer.media.video || peer.media.screen) ? (
                <StreamVideo stream={peer.stream} label={`${peerName}’s video`} />
              ) : (
                <>
                  {peer.stream && <StreamVideo stream={peer.stream} label={`${peerName}’s audio`} />}
                  <div className="live-avatar live-avatar-large" aria-hidden="true">{peerName.slice(0, 1).toUpperCase()}</div>
                </>
              )}
              <span className="live-name-tag">
                {peerName}
                {!peer.media.audio && <MicOff size={14} aria-label="muted" />}
                {peer.media.screen && ' · sharing screen'}
              </span>
              {peerConnecting && <span className="live-chip live-chip-center">{peer.connection === 'failed' ? 'Connection lost, retrying…' : 'Connecting…'}</span>}
            </div>
          ) : (
            <div className="live-waiting">
              <div className="live-avatar live-avatar-large" aria-hidden="true">{otherName.slice(0, 1).toUpperCase()}</div>
              <p>Waiting for {otherName} to join…</p>
            </div>
          )}
          {whiteboardOpen && peer?.stream && (
            <div className="live-pip live-pip-left">
              <StreamVideo stream={peer.stream} label={`${peerName}’s video`} />
            </div>
          )}
          <div className="live-pip">
            {ownVideoStream && (cameraOn || screenTrack) ? (
              <StreamVideo stream={ownVideoStream} muted mirrored={!screenTrack} label="Your video" />
            ) : (
              <div className="live-avatar" aria-hidden="true">You</div>
            )}
          </div>
        </main>

        {panel === 'chat' && <ChatPanel messages={room.chat} selfId={room.self?.userId} onSend={room.sendChat} onClose={toggleChat} />}
      </div>

      <footer className="live-controls" aria-label="Call controls">
        <button type="button" className={`live-round${micOn ? '' : ' is-off'}`} onClick={toggleMic} disabled={!localStream?.getAudioTracks().length} aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'} title={micOn ? 'Mute microphone' : 'Unmute microphone'}>
          {micOn ? <Mic size={20} /> : <MicOff size={20} />}
        </button>
        <button type="button" className={`live-round${cameraOn ? '' : ' is-off'}`} onClick={toggleCamera} disabled={!localStream?.getVideoTracks().length} aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'} title={cameraOn ? 'Turn camera off' : 'Turn camera on'}>
          {cameraOn ? <Video size={20} /> : <VideoOff size={20} />}
        </button>
        {typeof navigator.mediaDevices?.getDisplayMedia === 'function' && (
          <button type="button" className={`live-round${screenTrack ? ' is-active' : ''}`} onClick={() => void (screenTrack ? stopScreenShare() : startScreenShare())} aria-pressed={Boolean(screenTrack)} aria-label={screenTrack ? 'Stop sharing your screen' : 'Share your screen'} title={screenTrack ? 'Stop sharing your screen' : 'Share your screen'}>
            <MonitorUp size={20} />
          </button>
        )}
        <button type="button" className={`live-round${whiteboardOpen ? ' is-active' : ''}`} onClick={() => setWhiteboardOpen((open) => !open)} aria-pressed={whiteboardOpen} aria-label={whiteboardOpen ? 'Close whiteboard' : 'Open whiteboard'} title={whiteboardOpen ? 'Close whiteboard' : 'Open whiteboard'}>
          <PenLine size={20} />
        </button>
        <button type="button" className={`live-round${panel === 'chat' ? ' is-active' : ''}`} onClick={toggleChat} aria-pressed={panel === 'chat'} aria-label={panel === 'chat' ? 'Close chat' : `Open chat${unreadChat ? `, ${unreadChat} new` : ''}`} title="Chat">
          <MessageSquare size={20} />
          {unreadChat > 0 && <span className="live-badge">{unreadChat}</span>}
        </button>
        {isTeacher && isRecordingSupported() && (
          <button type="button" className={`live-round${isRecording ? ' is-recording' : ''}`} onClick={() => void (isRecording ? stopRecording() : startRecording())} aria-pressed={isRecording} aria-label={isRecording ? 'Stop recording and download' : 'Record this class'} title={isRecording ? 'Stop recording and download' : 'Record this class (saved to your computer)'}>
            <Circle size={20} fill={isRecording ? 'currentColor' : 'none'} />
          </button>
        )}
        <span className="live-controls-gap" />
        {isTeacher ? (
          confirmEnd ? (
            <div className="live-confirm" role="group" aria-label="End the class for everyone?">
              <span>End for everyone?</span>
              <button type="button" className="live-button live-button-danger" onClick={() => void endClass()}>End class</button>
              <button type="button" className="live-button live-button-quiet" onClick={() => setConfirmEnd(false)}>Keep going</button>
            </div>
          ) : (
            <>
              <button type="button" className="live-button live-button-quiet" onClick={() => void leaveClass()}>Leave</button>
              <button type="button" className="live-button live-button-danger" onClick={() => setConfirmEnd(true)}>
                <PhoneOff size={18} /> End class
              </button>
            </>
          )
        ) : (
          <button type="button" className="live-button live-button-danger" onClick={() => void leaveClass()}>
            <PhoneOff size={18} /> Leave class
          </button>
        )}
      </footer>
      {recordingNotice && <p className="live-toast" role="status">{recordingNotice}</p>}
    </div>
  )
}

function ChatPanel({ messages, selfId, onSend, onClose }: { messages: ChatMessage[]; selfId?: string; onSend: (text: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages.length])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const value = text.trim()
    if (!value) return
    setSending(true)
    setError(null)
    try {
      await onSend(value)
      setText('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your message could not be sent')
    } finally {
      setSending(false)
    }
  }

  return (
    <aside className="live-panel" aria-label="Class chat">
      <header>
        <strong>Chat</strong>
        <button type="button" className="live-link" onClick={onClose}>Close</button>
      </header>
      <ol ref={listRef} className="live-chat-list">
        {messages.length === 0 && <li className="live-chat-empty">Messages are saved with the class. Say hello!</li>}
        {messages.map((message) => (
          <li key={message.id} className={message.userId === selfId ? 'is-own' : ''}>
            <span className="live-chat-meta">{message.userId === selfId ? 'You' : message.senderName} · {formatTime(message.sentAt)}</span>
            <p>{message.text}</p>
          </li>
        ))}
      </ol>
      <form className="live-chat-form" onSubmit={(event) => void submit(event)}>
        <label className="live-visually-hidden" htmlFor="live-chat-input">Message</label>
        <input id="live-chat-input" value={text} maxLength={1000} onChange={(event) => setText(event.target.value)} placeholder="Write a message" autoComplete="off" />
        <button type="submit" className="live-round" disabled={sending || !text.trim()} aria-label="Send message" title="Send message">
          <Send size={16} />
        </button>
      </form>
      {error && <p className="live-error" role="alert">{error}</p>}
    </aside>
  )
}

/** After ending, the teacher confirms the attendance the room suggests and completes the class. */
function TeacherWrapUp({ classId, info, onDone }: { classId: string; info: LiveClassInfo; onDone: () => void }) {
  const [loadAttendance, attendance] = useLazyGetLiveAttendanceQuery()
  const [updateClass, update] = useUpdateClassMutation()
  const [choice, setChoice] = useState<'PRESENT' | 'LATE' | 'ABSENT' | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void loadAttendance(classId)
  }, [classId, loadAttendance])

  const suggested = attendance.data?.attendance ?? null
  const selected = choice ?? suggested ?? 'PRESENT'

  const complete = async () => {
    setError(null)
    try {
      await updateClass({ classId, body: { status: 'COMPLETED', attendance: selected } }).unwrap()
      onDone()
    } catch (cause) {
      setError(getErrorMessage(cause, 'The class could not be marked complete. Try again.'))
    }
  }

  return (
    <div className="live-page live-message-page">
      <h1>Class ended</h1>
      {attendance.isFetching ? (
        <p>Working out attendance…</p>
      ) : attendance.data ? (
        <p>
          {info.studentName}{' '}
          {attendance.data.firstJoinedAt
            ? `joined at ${formatTime(attendance.data.firstJoinedAt)} and was in class for ${attendance.data.minutesInClass} min.`
            : 'didn’t join the room.'}
        </p>
      ) : (
        <p>We couldn’t work out attendance automatically. Choose it below.</p>
      )}
      <label className="live-field">
        Attendance
        <select value={selected} onChange={(event) => setChoice(event.target.value as 'PRESENT' | 'LATE' | 'ABSENT')}>
          <option value="PRESENT">Present{suggested === 'PRESENT' ? ' (suggested)' : ''}</option>
          <option value="LATE">Late{suggested === 'LATE' ? ' (suggested)' : ''}</option>
          <option value="ABSENT">Absent{suggested === 'ABSENT' ? ' (suggested)' : ''}</option>
        </select>
      </label>
      <div className="live-actions-row">
        <button type="button" className="live-button" disabled={update.isLoading} onClick={() => void complete()}>
          {update.isLoading ? 'Saving…' : 'Mark class completed'}
        </button>
        <button type="button" className="live-button live-button-quiet" onClick={onDone}>Decide later</button>
      </div>
      {error && <p className="live-error" role="alert">{error}</p>}
    </div>
  )
}
