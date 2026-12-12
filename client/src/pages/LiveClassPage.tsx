import {
  BookOpen,
  Captions,
  Circle,
  Code2,
  Eye,
  ListChecks,
  Mic,
  MicOff,
  MessageSquare,
  MonitorUp,
  PenLine,
  PhoneOff,
  Send,
  Signal,
  SmilePlus,
  SwitchCamera,
  Video,
  VideoOff,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PageSkeleton } from '../components/Skeleton'
import { getErrorMessage } from '../lib/api-error'
import { ClassTimer } from '../live/ClassTimer'
import { LessonPanel } from '../live/LessonPanel'
import type { ChatMessage, ConnectionQuality, RemotePeer } from '../live/live-types'
import { REACTIONS, GESTURE_HELP } from '../live/reactions'
import { gesturesOnByDefault, useGestureReactions } from '../live/useGestureReactions'
import { HomeworkSection, PlanPanel } from '../live/PlanPanel'
import {
  downloadRecording,
  isRecordingSupported,
  startClassRecording,
  type ClassRecorder,
} from '../live/recorder'
import { SharedCodeEditor } from '../live/SharedCodeEditor'
import { captionsSupported, useCaptions } from '../live/useCaptions'
import { useLiveRoom } from '../live/useLiveRoom'
import { Whiteboard } from '../live/Whiteboard'
import { renderWhiteboardImage } from '../live/whiteboard-image'
import {
  useGetLiveClassQuery,
  useGetLiveLessonQuery,
  useLazyGetLiveAttendanceQuery,
  useSaveWhiteboardSnapshotMutation,
  useUpdateClassMutation,
  type LiveClassInfo,
} from '../store/api'
import '../LiveClass.css'

type MediaError = 'denied' | 'missing' | 'unsupported' | null
type StageView = 'video' | 'code' | 'lesson' | 'whiteboard'
type SidePanel = 'chat' | 'plan' | null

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

function StreamVideo({ stream, muted, mirrored, label, version = 0 }: { stream: MediaStream | null; muted?: boolean; mirrored?: boolean; label: string; version?: number }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    // A new version means a track inside the same stream was swapped (camera flipped): reattach it.
    if (video.srcObject === stream && version > 0) video.srcObject = null
    if (video.srcObject !== stream) video.srcObject = stream
    if (stream) void video.play().catch(() => undefined)
  }, [stream, version])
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

const QUALITY_LABEL: Record<ConnectionQuality, string> = {
  good: 'Good connection',
  fair: 'Unstable connection',
  poor: 'Weak connection',
  unknown: 'Checking connection',
}

function QualityIcon({ quality, relayed }: { quality: ConnectionQuality; relayed?: boolean }) {
  return (
    <span className={`live-quality live-quality-${quality}`} title={`${QUALITY_LABEL[quality]}${relayed ? ' (through the relay server)' : ''}`}>
      <Signal size={14} aria-hidden="true" />
      <span className="live-visually-hidden">{QUALITY_LABEL[quality]}</span>
    </span>
  )
}

/** A big emoji that pops up over someone's video, with a few smaller ones floating up. */
function ReactionBurst({ reaction }: { reaction?: { id: number; emoji: string } }) {
  if (!reaction) return null
  return (
    <div key={reaction.id} className="live-reaction" role="img" aria-label={`Reaction ${reaction.emoji}`}>
      <span className="live-reaction-main">{reaction.emoji}</span>
      {[0, 1, 2, 3, 4].map((index) => (
        <span key={index} className={`live-reaction-float live-reaction-float-${index}`} aria-hidden="true">{reaction.emoji}</span>
      ))}
    </div>
  )
}

/** One person's video (or their initial when the camera is off), with name, mute and status. */
function PersonTile({ peer, fallbackName, isTeacherView, compact, reaction }: { peer: RemotePeer | undefined; fallbackName: string; isTeacherView: boolean; compact?: boolean; reaction?: { id: number; emoji: string } }) {
  const name = peer?.name || fallbackName
  if (!peer) {
    return (
      <div className={`live-tile live-tile-waiting${compact ? ' is-compact' : ''}`}>
        <div className="live-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</div>
        <p>Waiting for {name}…</p>
      </div>
    )
  }
  const showVideo = peer.stream && (peer.media.video || peer.media.screen)
  return (
    <div className={`live-tile${compact ? ' is-compact' : ''}`}>
      {peer.stream && <StreamVideo stream={peer.stream} label={`${name}’s ${showVideo ? 'video' : 'audio'}`} />}
      {!showVideo && <div className="live-avatar live-avatar-large" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</div>}
      <span className="live-name-tag">
        <QualityIcon quality={peer.quality} relayed={peer.relayed} />
        {name}
        {!peer.media.audio && <MicOff size={14} aria-label="muted" />}
        {peer.media.screen && ' · sharing screen'}
      </span>
      {isTeacherView && peer.role === 'STUDENT' && !peer.focused && (
        <span className="live-chip live-chip-focus" role="status">{name.split(' ')[0]} switched to another tab</span>
      )}
      {peer.quality === 'poor' && peer.connection === 'connected' && <span className="live-chip live-chip-weak">Weak connection</span>}
      {peer.connection !== 'connected' && (
        <span className="live-chip live-chip-center">{peer.connection === 'failed' ? 'Connection lost, retrying…' : 'Connecting…'}</span>
      )}
      <ReactionBurst reaction={reaction} />
    </div>
  )
}

type Facing = 'user' | 'environment'
const CAMERA_QUALITY = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } }

/** Which way a camera points. Laptop webcams don't say, and they face the person. */
function facingOf(track: MediaStreamTrack | undefined): Facing {
  return track?.getSettings().facingMode === 'environment' ? 'environment' : 'user'
}

/**
 * Opens the other camera on a phone or tablet. The old camera is stopped first, because many phones
 * can't run both at once. Falls back to "any other camera" by device id, then to the old side.
 */
async function openOtherCamera(current: MediaStreamTrack | undefined): Promise<MediaStreamTrack | null> {
  const next: Facing = facingOf(current) === 'user' ? 'environment' : 'user'
  const currentDeviceId = current?.getSettings().deviceId
  current?.stop()
  const attempts: MediaTrackConstraints[] = [
    { ...CAMERA_QUALITY, facingMode: { exact: next } },
  ]
  const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput')
  const other = cameras.find((device) => device.deviceId && device.deviceId !== currentDeviceId)
  if (other) attempts.push({ ...CAMERA_QUALITY, deviceId: { exact: other.deviceId } })
  attempts.push({ ...CAMERA_QUALITY, facingMode: next === 'user' ? 'environment' : 'user' })
  for (const video of attempts) {
    try {
      const track = (await navigator.mediaDevices.getUserMedia({ video })).getVideoTracks()[0]
      if (track) return track
    } catch {
      // Try the next way of asking for a camera.
    }
  }
  return null
}

/**
 * Asks for the camera and microphone, falling back to just one of them when the other is missing.
 * Phones open the front camera, like any video call app.
 */
async function openLocalMedia(): Promise<{ stream: MediaStream | null; error: MediaError }> {
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, error: 'unsupported' }
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  const video = { ...CAMERA_QUALITY, facingMode: { ideal: 'user' } }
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
  const [searchParams] = useSearchParams()
  const isTeacher = info.role === 'TEACHER'
  const [observe, setObserve] = useState(() => !isTeacher && searchParams.get('watch') === '1')
  const myRole = isTeacher ? 'TEACHER' : observe ? 'OBSERVER' : 'STUDENT'
  const otherName = isTeacher ? info.studentName : info.teacherName
  const title = info.classSession.title || info.classSession.courseTitle || 'Live class'

  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [mediaError, setMediaError] = useState<MediaError>(null)
  const [mediaLoading, setMediaLoading] = useState(!observe)
  const [micOn, setMicOn] = useState(true)
  const [cameraOn, setCameraOn] = useState(true)
  // Your own front camera is shown mirrored, like a mirror; the back camera and what others see never are.
  const [facing, setFacing] = useState<Facing>('user')
  const [canFlip, setCanFlip] = useState(false)
  const [flipping, setFlipping] = useState(false)
  const [cameraVersion, setCameraVersion] = useState(0)
  const [gesturesOn, setGesturesOn] = useState(gesturesOnByDefault)
  const [reactionsOpen, setReactionsOpen] = useState(false)
  const [screenTrack, setScreenTrack] = useState<MediaStreamTrack | null>(null)
  const [panel, setPanel] = useState<SidePanel>(() => (window.matchMedia('(min-width: 861px)').matches ? 'chat' : null))
  const [stage, setStage] = useState<StageView>('video')
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [finished, setFinished] = useState<'left' | 'ended' | null>(null)
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null)
  const recorderRef = useRef<ClassRecorder | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  // Messages from before you opened the page are history, not new.
  const [chatSeenAt, setChatSeenAt] = useState(() => new Date().toISOString())

  const room = useLiveRoom({ classId, localStream, fallbackIceServers: info.iceServers, observe })
  const { publishMedia, setOutgoingVideo, sendCaption, sendFocus, clearNotice } = room
  const lesson = useGetLiveLessonQuery({ classId }, { skip: observe })
  const [saveSnapshot] = useSaveWhiteboardSnapshotMutation()

  // ---- Camera and microphone (never opened when watching quietly)
  useEffect(() => {
    if (observe) return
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
      setFacing(facingOf(stream?.getVideoTracks()[0]))
      setMediaLoading(false)
      // Offer "flip camera" only where there is more than one camera (phones, tablets).
      if (stream?.getVideoTracks().length) {
        void navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            if (active) setCanFlip(devices.filter((device) => device.kind === 'videoinput').length > 1)
          })
          .catch(() => undefined)
      }
    })
    return () => {
      active = false
      opened?.getTracks().forEach((track) => track.stop())
    }
  }, [observe])

  const stopLocalMedia = useCallback(() => {
    localStream?.getTracks().forEach((track) => track.stop())
    screenTrack?.stop()
  }, [localStream, screenTrack])

  useEffect(() => {
    if (!observe) publishMedia({ audio: micOn, video: cameraOn, screen: Boolean(screenTrack) })
  }, [cameraOn, micOn, observe, publishMedia, screenTrack])

  // ---- Notices from the room, shown briefly.
  useEffect(() => {
    if (room.roomNotice) {
      setToast({ text: room.roomNotice })
      clearNotice()
    }
  }, [clearNotice, room.roomNotice])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.action ? 12_000 : 4_000)
    return () => window.clearTimeout(timer)
  }, [toast])

  // ---- Focus check: tell the teacher when the student's class tab goes to the background.
  useEffect(() => {
    if (myRole !== 'STUDENT' || room.status !== 'joined') return
    const onChange = () => sendFocus(!document.hidden)
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [myRole, room.status, sendFocus])

  // ---- Captions: transcribe my own voice while captions are on.
  useCaptions(room.captionsOn && room.status === 'joined' && !observe, micOn, sendCaption)

  // ---- Someone pressed Run: bring everyone to the code so they see the result.
  useEffect(() => {
    if (room.runSignal) setStage('code')
  }, [room.runSignal])
  // The teacher showed a lesson file: open the lesson for the student.
  useEffect(() => {
    if (!isTeacher && room.presented.resourceId) setStage('lesson')
  }, [isTeacher, room.presented.resourceId])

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

  const flipCamera = async () => {
    if (!localStream || flipping) return
    setFlipping(true)
    const old = localStream.getVideoTracks()[0]
    const track = await openOtherCamera(old)
    if (old) localStream.removeTrack(old)
    if (track) {
      track.enabled = cameraOn
      localStream.addTrack(track)
      setFacing(facingOf(track))
      if (!screenTrack) await setOutgoingVideo(track)
    } else {
      setToast({ text: 'The other camera couldn’t be opened.' })
      if (!screenTrack) await setOutgoingVideo(null)
      setCameraOn(false)
    }
    setCameraVersion((version) => version + 1)
    setFlipping(false)
  }

  const flipButton = (size: number) =>
    canFlip && localStream?.getVideoTracks().length ? (
      <button type="button" className="live-round" onClick={() => void flipCamera()} disabled={flipping} aria-label="Switch between front and back camera" title="Switch camera">
        <SwitchCamera size={size} />
      </button>
    ) : null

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

  // Who is who in the room. Someone watching quietly sends no video, so they get no tile.
  const teacherPeer = room.peers.find((peer) => peer.role === 'TEACHER')
  const studentPeer = room.peers.find((peer) => peer.role === 'STUDENT')
  const watching = room.peers.some((peer) => peer.role === 'OBSERVER')
  const mainPeer = isTeacher ? studentPeer : teacherPeer
  // ---- Reactions: hold up a thumbs up (or peace sign, open hand...) and everyone sees a big emoji.
  const cameraTrack = useMemo(
    () => localStream?.getVideoTracks()[0] ?? null,
    // cameraVersion: the track changes when the camera is flipped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localStream, cameraVersion],
  )
  const gestureStatus = useGestureReactions(
    gesturesOn && !observe && room.status === 'joined' && cameraOn && !screenTrack,
    cameraTrack,
    room.sendReaction,
  )
  const reactionFor = (socketId: string | undefined) => room.reactions.find((item) => item.socketId === socketId)
  const toggleGestures = () => {
    const next = !gesturesOn
    window.localStorage.setItem('live-gestures', next ? 'on' : 'off')
    setGesturesOn(next)
  }
  const sendReaction = (emoji: string) => {
    room.sendReaction(emoji)
    setReactionsOpen(false)
  }

  const ownVideoStream = useMemo(() => {
    if (screenTrack) return new MediaStream([screenTrack])
    return localStream
  }, [localStream, screenTrack])

  // ---- Recording: everyone's video and voice.
  const recordingStreams = useRef<MediaStream[]>([])
  const ownRecordingStream = useMemo(() => {
    if (!localStream) return null
    const video = screenTrack ?? localStream.getVideoTracks()[0]
    return new MediaStream([...(video ? [video] : []), ...localStream.getAudioTracks()])
    // cameraVersion: the camera track changes when the camera is flipped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStream, screenTrack, cameraVersion])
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
    setToast({ text: 'Recording saved to your downloads.' })
  }, [info.classSession.scheduledAt, room, title])

  const startRecording = () => {
    try {
      recorderRef.current = startClassRecording(() => recordingStreams.current)
      setIsRecording(true)
      room.announceRecording(true)
    } catch (cause) {
      setToast({ text: cause instanceof Error ? cause.message : 'Recording could not start' })
    }
  }

  // ---- Whiteboard pictures for the class history (teacher's browser saves them).
  const snapshotWhiteboard = useCallback(
    async (reason: 'CLEARED' | 'ENDED') => {
      const image = renderWhiteboardImage(room.whiteboardOps)
      if (!image) return
      await saveSnapshot({ classId, image, reason }).unwrap().catch(() => undefined)
    },
    [classId, room.whiteboardOps, saveSnapshot],
  )
  const { sendWhiteboard } = room
  const drawOnWhiteboard = useCallback(
    (op: Parameters<typeof sendWhiteboard>[0]) => {
      if (op.type === 'clear' && isTeacher) void snapshotWhiteboard('CLEARED')
      sendWhiteboard(op)
    },
    [isTeacher, sendWhiteboard, snapshotWhiteboard],
  )

  // ---- Chat: count messages that arrive while the chat panel is closed.
  const unreadChat = panel === 'chat' ? 0 : room.chat.filter((message) => message.sentAt > chatSeenAt).length
  const togglePanel = (next: Exclude<SidePanel, null>) => {
    if (panel === 'chat' || next === 'chat') setChatSeenAt(room.chat.at(-1)?.sentAt ?? chatSeenAt)
    setPanel((open) => (open === next ? null : next))
  }
  const toggleStage = (next: StageView) => setStage((current) => (current === next ? 'video' : next))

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

  const wrapUpNudge = useCallback(() => {
    if (!isTeacher) return
    setToast({
      text: '5 minutes left. Time to wrap up and assign homework.',
      action: { label: 'Open plan', run: () => setPanel('plan') },
    })
  }, [isTeacher])

  const leaveClass = async () => {
    await stopRecording()
    room.leave()
    stopLocalMedia()
    setFinished('left')
  }

  const endClass = async () => {
    setConfirmEnd(false)
    await stopRecording()
    await snapshotWhiteboard('ENDED')
    room.endClass()
    room.leave()
    stopLocalMedia()
    setFinished('ended')
  }

  const homework = {
    classId,
    courseId: info.classSession.courseId,
    lessonId: lesson.data?.lesson?.id ?? info.classSession.lessonId,
    childId: info.classSession.childId,
    lessonTitle: lesson.data?.lesson?.title,
    instructions: lesson.data?.lesson?.homeworkInstruction,
  }

  if (finished === 'ended' && isTeacher) {
    return <TeacherWrapUp classId={classId} info={info} homework={homework} onDone={() => navigate(portalPath)} />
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
          {endedByTeacher && <Link className="live-button" to={`/live/${encodeURIComponent(classId)}/timeline`}>See the class timeline</Link>}
          <Link className="live-button live-button-quiet" to={portalPath}>Back to your portal</Link>
        </div>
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
    const watchQuietly = () => {
      stopLocalMedia()
      setLocalStream(null)
      setMediaLoading(false)
      setObserve(true)
    }
    return (
      <div className="live-page live-lobby">
        <section className="live-lobby-preview">
          <div className="live-preview-frame">
            {observe ? (
              <div className="live-lobby-watch"><Eye size={32} aria-hidden="true" /><p>You’ll watch quietly: your camera and microphone stay off.</p></div>
            ) : localStream && cameraOn ? (
              <StreamVideo stream={localStream} muted mirrored={facing === 'user'} version={cameraVersion} label="Your camera preview" />
            ) : (
              <div className="live-avatar" aria-hidden="true">{mediaLoading ? '…' : 'You'}</div>
            )}
            {!observe && (
              <div className="live-preview-controls">
                <button type="button" className={`live-round${micOn ? '' : ' is-off'}`} onClick={toggleMic} disabled={!localStream?.getAudioTracks().length} aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'} title={micOn ? 'Mute microphone' : 'Unmute microphone'}>
                  {micOn ? <Mic size={18} /> : <MicOff size={18} />}
                </button>
                <button type="button" className={`live-round${cameraOn ? '' : ' is-off'}`} onClick={toggleCamera} disabled={!localStream?.getVideoTracks().length} aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'} title={cameraOn ? 'Turn camera off' : 'Turn camera on'}>
                  {cameraOn ? <Video size={18} /> : <VideoOff size={18} />}
                </button>
                {flipButton(18)}
              </div>
            )}
          </div>
          {mediaError && !observe && <p className="live-warning" role="status">{MEDIA_MESSAGES[mediaError]}</p>}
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
            <div className="live-actions-row live-actions-start">
              <button type="button" className="live-button live-button-large" disabled={mediaLoading} onClick={room.join}>
                {mediaLoading ? 'Checking your camera…' : observe ? 'Start watching' : 'Join class'}
              </button>
              {!isTeacher && !observe && (
                <button type="button" className="live-button live-button-quiet" onClick={watchQuietly} title="For parents: see and hear the class from another device, without being seen">
                  <Eye size={16} /> Watch quietly instead
                </button>
              )}
              {observe && (
                <button type="button" className="live-button live-button-quiet" onClick={() => window.location.assign(`/live/${encodeURIComponent(classId)}`)}>
                  Join as the student instead
                </button>
              )}
            </div>
          ) : !info.hasEnded ? (
            <>
              <p className="live-warning">The room opens at {formatTime(info.opensAt)}, 30 minutes before the class.</p>
              <button type="button" className="live-button live-button-quiet" onClick={onRefresh}>Check again</button>
            </>
          ) : (
            <p className="live-warning">This class has ended.</p>
          )}
          <Link className="live-link" to={portalPath}>Back to your portal</Link>
          <p className="live-fineprint">
            Video goes directly between your browser and {otherName}’s, encrypted end to end.
            {!isTeacher && !observe && ' Your teacher can see if you switch to another tab during class.'}
          </p>
        </section>
      </div>
    )
  }

  // ---- The class room.
  const ownTile = (
    <div className="live-tile live-tile-own">
      {ownVideoStream && (cameraOn || screenTrack) ? (
        <StreamVideo stream={ownVideoStream} muted mirrored={!screenTrack && facing === 'user'} version={cameraVersion} label="Your video" />
      ) : (
        <div className="live-avatar" aria-hidden="true">You</div>
      )}
      <span className="live-name-tag">You{!micOn && <MicOff size={14} aria-label="muted" />}</span>
      <ReactionBurst reaction={reactionFor('self')} />
    </div>
  )
  const people = observe ? (
    <>
      <PersonTile peer={teacherPeer} reaction={reactionFor(teacherPeer?.socketId)} fallbackName={info.teacherName} isTeacherView={false} compact />
      <PersonTile peer={studentPeer} reaction={reactionFor(studentPeer?.socketId)} fallbackName={info.studentName} isTeacherView={false} compact />
    </>
  ) : (
    <>
      <PersonTile peer={mainPeer} reaction={reactionFor(mainPeer?.socketId)} fallbackName={otherName} isTeacherView={isTeacher} compact />
      {ownTile}
    </>
  )
  const ownCaptionHint = room.captionsOn && !observe && !captionsSupported()

  return (
    <div className="live-page live-room">
      <header className="live-room-header">
        <div>
          <strong>{title}</strong>
          <span>{observe ? `${info.studentName} with ${info.teacherName}` : `With ${otherName}`}</span>
        </div>
        <div className="live-header-status">
          <ClassTimer scheduledAt={info.classSession.scheduledAt} durationMinutes={info.classSession.durationMinutes} onWrapUp={wrapUpNudge} />
          {observe && <span className="live-chip"><Eye size={12} /> Watching quietly</span>}
          {watching && !observe && <span className="live-chip" title="A parent is watching from another device"><Eye size={12} /> Parent watching</span>}
          {room.captionsOn && <span className="live-chip"><Captions size={12} /> Captions on</span>}
          {room.recording && <span className="live-recording-badge"><Circle size={10} fill="currentColor" /> Recording</span>}
          {room.status === 'reconnecting' && <span className="live-chip live-chip-warn">Reconnecting…</span>}
          {room.status === 'connecting' && <span className="live-chip">Connecting…</span>}
        </div>
      </header>
      {room.status === 'connecting' && room.connectFailures >= 3 && (
        <p className="live-network-banner" role="status">
          We can’t reach the class server yet and are still trying. Check your internet connection. If it keeps happening, tell your teacher or support.
        </p>
      )}
      {room.ownQuality === 'poor' && room.status === 'joined' && (
        <p className="live-network-banner" role="status">Your network is weak. Turning off your camera can help the class stay smooth.</p>
      )}
      {room.controlRequest && (
        <div className="live-request-banner" role="alertdialog" aria-label="Control request">
          <span>{room.controlRequest} would like to type in your code.</span>
          <button type="button" className="live-button live-button-small" onClick={() => room.setCodeMode('teacher')}>Allow</button>
          <button type="button" className="live-button live-button-small live-button-quiet" onClick={room.declineControl}>Not now</button>
        </div>
      )}

      <div className={`live-room-body${panel ? ' has-panel' : ''}`}>
        <main className={`live-stage${stage !== 'video' ? ' has-tool' : ''}${observe && stage === 'video' ? ' is-pair' : ''}`}>
          {stage === 'video' ? (
            observe ? (
              <>
                <PersonTile peer={teacherPeer} reaction={reactionFor(teacherPeer?.socketId)} fallbackName={info.teacherName} isTeacherView={false} />
                <PersonTile peer={studentPeer} reaction={reactionFor(studentPeer?.socketId)} fallbackName={info.studentName} isTeacherView={false} />
              </>
            ) : (
              <>
                <PersonTile peer={mainPeer} reaction={reactionFor(mainPeer?.socketId)} fallbackName={otherName} isTeacherView={isTeacher} />
                <div className="live-pip">{ownTile}</div>
              </>
            )
          ) : (
            <>
              <div className="live-tool-area">
                {stage === 'code' && room.sharedCode && (
                  <SharedCodeEditor
                    shared={room.sharedCode}
                    role={myRole}
                    mode={room.codeMode}
                    starterCode={lesson.data?.lesson?.starterCode}
                    lessonLanguage={lesson.data?.lesson?.codingLanguage}
                    runSignal={room.runSignal}
                    onRun={room.runCodeForEveryone}
                    onSetMode={room.setCodeMode}
                    onRequestControl={() => {
                      room.requestControl()
                      setToast({ text: `Asked ${info.studentName.split(' ')[0]} for control.` })
                    }}
                  />
                )}
                {stage === 'lesson' && <LessonPanel classId={classId} isTeacher={isTeacher} presented={room.presented} onPresent={room.present} />}
                {stage === 'whiteboard' && (
                  <Whiteboard ops={room.whiteboardOps} canClear={isTeacher} onDraw={drawOnWhiteboard} subscribe={room.onWhiteboard} readOnly={observe} />
                )}
              </div>
              <div className="live-people">{people}</div>
            </>
          )}
          {room.captionsOn && (room.captions.length > 0 || ownCaptionHint) && (
            <div className="live-captions" aria-live="polite">
              {room.captions.slice(-2).map((caption) => (
                <p key={`${caption.socketId}-${caption.at}`}><strong>{caption.name}:</strong> {caption.text}</p>
              ))}
              {ownCaptionHint && <p className="live-muted">Your browser can’t make captions of your voice. Chrome, Edge or Safari can.</p>}
            </div>
          )}
        </main>

        {panel === 'chat' && <ChatPanel messages={room.chat} selfId={room.self?.userId} canSend={!observe} onSend={room.sendChat} onClose={() => togglePanel('chat')} />}
        {panel === 'plan' && (
          <aside className="live-panel" aria-label="Class plan">
            <header>
              <strong>Plan</strong>
              <button type="button" className="live-link" onClick={() => togglePanel('plan')}>Close</button>
            </header>
            <PlanPanel isTeacher={isTeacher} agenda={room.agenda} onSaveAgenda={room.saveAgenda} initialNotes={room.initialNotes} onSaveNotes={room.saveNotes} homework={homework} />
          </aside>
        )}
      </div>

      <footer className="live-controls" aria-label="Call controls">
        {!observe && (
          <>
            <button type="button" className={`live-round${micOn ? '' : ' is-off'}`} onClick={toggleMic} disabled={!localStream?.getAudioTracks().length} aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'} title={micOn ? 'Mute microphone' : 'Unmute microphone'}>
              {micOn ? <Mic size={20} /> : <MicOff size={20} />}
            </button>
            <button type="button" className={`live-round${cameraOn ? '' : ' is-off'}`} onClick={toggleCamera} disabled={!localStream?.getVideoTracks().length} aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'} title={cameraOn ? 'Turn camera off' : 'Turn camera on'}>
              {cameraOn ? <Video size={20} /> : <VideoOff size={20} />}
            </button>
            {flipButton(20)}
            {typeof navigator.mediaDevices?.getDisplayMedia === 'function' && (
              <button type="button" className={`live-round${screenTrack ? ' is-active' : ''}`} onClick={() => void (screenTrack ? stopScreenShare() : startScreenShare())} aria-pressed={Boolean(screenTrack)} aria-label={screenTrack ? 'Stop sharing your screen' : 'Share your screen'} title={screenTrack ? 'Stop sharing your screen' : 'Share your screen'}>
                <MonitorUp size={20} />
              </button>
            )}
            <div className="live-reactions-wrap">
              <button type="button" className={`live-round${reactionsOpen ? ' is-active' : ''}`} onClick={() => setReactionsOpen((open) => !open)} aria-expanded={reactionsOpen} aria-haspopup="true" aria-label="Reactions" title="Reactions">
                <SmilePlus size={20} />
              </button>
              {reactionsOpen && (
                <div className="live-reactions-menu" role="group" aria-label="Send a reaction">
                  <div className="live-reactions-row">
                    {REACTIONS.map((emoji) => (
                      <button key={emoji} type="button" onClick={() => sendReaction(emoji)} aria-label={`Send ${emoji}`}>{emoji}</button>
                    ))}
                  </div>
                  <label className="live-reactions-toggle">
                    <input type="checkbox" checked={gesturesOn} onChange={toggleGestures} />
                    <span>
                      React with hand gestures
                      <small>
                        {gestureStatus === 'loading' ? 'Getting ready…'
                          : gestureStatus === 'unavailable' ? 'Not available on this device.'
                          : gesturesOn && !cameraOn ? 'Turn your camera on to use gestures.'
                          : GESTURE_HELP}
                      </small>
                    </span>
                  </label>
                </div>
              )}
            </div>
            <span className="live-controls-divider" aria-hidden="true" />
          </>
        )}
        <button type="button" className={`live-round${stage === 'code' ? ' is-active' : ''}`} onClick={() => toggleStage('code')} aria-pressed={stage === 'code'} aria-label={stage === 'code' ? 'Back to video' : 'Open the shared code editor'} title="Shared code editor">
          <Code2 size={20} />
        </button>
        <button type="button" className={`live-round${stage === 'lesson' ? ' is-active' : ''}`} onClick={() => toggleStage('lesson')} aria-pressed={stage === 'lesson'} aria-label={stage === 'lesson' ? 'Back to video' : 'Open the lesson'} title="Lesson and slides">
          <BookOpen size={20} />
        </button>
        <button type="button" className={`live-round${stage === 'whiteboard' ? ' is-active' : ''}`} onClick={() => toggleStage('whiteboard')} aria-pressed={stage === 'whiteboard'} aria-label={stage === 'whiteboard' ? 'Back to video' : 'Open whiteboard'} title="Whiteboard">
          <PenLine size={20} />
        </button>
        <button type="button" className={`live-round${panel === 'chat' ? ' is-active' : ''}`} onClick={() => togglePanel('chat')} aria-pressed={panel === 'chat'} aria-label={panel === 'chat' ? 'Close chat' : `Open chat${unreadChat ? `, ${unreadChat} new` : ''}`} title="Chat">
          <MessageSquare size={20} />
          {unreadChat > 0 && <span className="live-badge">{unreadChat}</span>}
        </button>
        <button type="button" className={`live-round${panel === 'plan' ? ' is-active' : ''}`} onClick={() => togglePanel('plan')} aria-pressed={panel === 'plan'} aria-label={panel === 'plan' ? 'Close plan' : 'Open agenda, notes and homework'} title={isTeacher ? 'Agenda, notes and homework' : 'Agenda'}>
          <ListChecks size={20} />
        </button>
        {!observe && (
          <button type="button" className={`live-round${room.captionsOn ? ' is-active' : ''}`} onClick={() => room.setCaptionsActive(!room.captionsOn)} aria-pressed={room.captionsOn} aria-label={room.captionsOn ? 'Turn off captions' : 'Turn on captions'} title="Live captions (uses your browser’s speech recognition)">
            <Captions size={20} />
          </button>
        )}
        {isTeacher && isRecordingSupported() && (
          <button type="button" className={`live-round${isRecording ? ' is-recording' : ''}`} onClick={() => void (isRecording ? stopRecording() : startRecording())} aria-pressed={isRecording} aria-label={isRecording ? 'Stop recording and download' : 'Record this class'} title={isRecording ? 'Stop recording and download' : 'Record this class (saved to your computer)'}>
            <Circle size={20} fill={isRecording ? 'currentColor' : 'none'} />
          </button>
        )}
        <span className="live-controls-gap" />
        {room.ownQuality !== 'unknown' && !observe && <QualityIcon quality={room.ownQuality} />}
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
            <PhoneOff size={18} /> {observe ? 'Stop watching' : 'Leave class'}
          </button>
        )}
      </footer>
      {toast && (
        <div className="live-toast" role="status">
          <span>{toast.text}</span>
          {toast.action && (
            <button type="button" className="live-link" onClick={() => {
              toast.action?.run()
              setToast(null)
            }}>{toast.action.label}</button>
          )}
        </div>
      )}
    </div>
  )
}

function ChatPanel({ messages, selfId, canSend, onSend, onClose }: { messages: ChatMessage[]; selfId?: string; canSend: boolean; onSend: (text: string) => Promise<void>; onClose: () => void }) {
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
      {canSend ? (
        <form className="live-chat-form" onSubmit={(event) => void submit(event)}>
          <label className="live-visually-hidden" htmlFor="live-chat-input">Message</label>
          <input id="live-chat-input" value={text} maxLength={1000} onChange={(event) => setText(event.target.value)} placeholder="Write a message" autoComplete="off" />
          <button type="submit" className="live-round" disabled={sending || !text.trim()} aria-label="Send message" title="Send message">
            <Send size={16} />
          </button>
        </form>
      ) : (
        <p className="live-chat-readonly">You’re watching quietly, so chat is read-only.</p>
      )}
      {error && <p className="live-error" role="alert">{error}</p>}
    </aside>
  )
}

/** After ending, the teacher confirms the attendance the room suggests, assigns homework and completes the class. */
function TeacherWrapUp({ classId, info, homework, onDone }: { classId: string; info: LiveClassInfo; homework: Parameters<typeof HomeworkSection>[0]; onDone: () => void }) {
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
    <div className="live-page live-wrapup">
      <section className="live-wrapup-card">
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
        <Link className="live-link" to={`/live/${encodeURIComponent(classId)}/timeline`}>See the class timeline</Link>
      </section>
      <section className="live-wrapup-card">
        <HomeworkSection {...homework} />
      </section>
    </div>
  )
}
