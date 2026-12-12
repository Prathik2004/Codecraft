import { useEffect, useRef, useState } from 'react'
import type { GestureRecognizer } from '@mediapipe/tasks-vision'
import { GestureStabilizer, type Reaction } from './reactions'

export type GestureStatus = 'off' | 'loading' | 'on' | 'unavailable'

const SAMPLE_EVERY_MS = 200
let recognizerPromise: Promise<GestureRecognizer> | null = null

/**
 * Loads MediaPipe's hand-gesture model once, in the browser. Everything runs on this device: no
 * video leaves it for this, and the files come from this site (/mediapipe/).
 */
function loadRecognizer(): Promise<GestureRecognizer> {
  recognizerPromise ??= (async () => {
    const { FilesetResolver, GestureRecognizer } = await import('@mediapipe/tasks-vision')
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe')
    const create = (delegate: 'GPU' | 'CPU') =>
      GestureRecognizer.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: '/mediapipe/gesture_recognizer.task', delegate },
        runningMode: 'VIDEO',
        numHands: 1,
      })
    try {
      return await create('GPU')
    } catch {
      return create('CPU')
    }
  })().catch((cause: unknown) => {
    recognizerPromise = null
    throw cause
  })
  return recognizerPromise
}

/** Whether to turn gestures on before the person chooses: yes, unless they asked to save data. */
export function gesturesOnByDefault(): boolean {
  const saved = window.localStorage.getItem('live-gestures')
  if (saved) return saved === 'on'
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return !connection?.saveData
}

/**
 * Watches your own camera a few times a second and calls `onReaction` when you hold up a gesture
 * (thumbs up, peace sign...). Uses a hidden copy of the camera track, so the call is unaffected.
 */
export function useGestureReactions(enabled: boolean, track: MediaStreamTrack | null, onReaction: (reaction: Reaction) => void) {
  const [status, setStatus] = useState<GestureStatus>('off')
  const callback = useRef(onReaction)
  useEffect(() => {
    callback.current = onReaction
  }, [onReaction])

  useEffect(() => {
    if (!enabled || !track || track.readyState !== 'live') {
      setStatus('off')
      return
    }
    let stopped = false
    let timer = 0
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = new MediaStream([track])
    void video.play().catch(() => undefined)
    const stabilizer = new GestureStabilizer()
    setStatus('loading')

    loadRecognizer()
      .then((recognizer) => {
        if (stopped) return
        setStatus('on')
        const tick = () => {
          if (stopped) return
          if (!document.hidden && track.enabled && video.readyState >= 2 && video.videoWidth > 0) {
            try {
              const now = performance.now()
              const best = recognizer.recognizeForVideo(video, now).gestures[0]?.[0]
              const reaction = stabilizer.feed(best?.categoryName ?? null, best?.score ?? 0, now)
              if (reaction) callback.current(reaction)
            } catch {
              // A frame that can't be read (camera switching) is skipped.
            }
          }
          timer = window.setTimeout(tick, SAMPLE_EVERY_MS)
        }
        tick()
      })
      .catch((cause: unknown) => {
        console.warn('Live class: gesture reactions are unavailable', cause)
        if (!stopped) setStatus('unavailable')
      })

    return () => {
      stopped = true
      window.clearTimeout(timer)
      video.pause()
      video.srcObject = null
    }
  }, [enabled, track])

  return status
}
