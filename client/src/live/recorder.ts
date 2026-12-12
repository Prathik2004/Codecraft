/**
 * Records the class in the teacher's browser, with no server or paid service involved: both videos
 * are drawn side by side onto a canvas, both voices are mixed with the Web Audio API, and
 * MediaRecorder turns that into a WebM file the teacher downloads at the end.
 */
export interface ClassRecorder {
  stop: () => Promise<Blob>
}

const WIDTH = 1280
const HEIGHT = 720

function pickMimeType(): string | undefined {
  const options = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
  return options.find((type) => MediaRecorder.isTypeSupported(type))
}

function videoFor(stream: MediaStream): HTMLVideoElement {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  void video.play().catch(() => undefined)
  return video
}

function drawFitted(context: CanvasRenderingContext2D, video: HTMLVideoElement, x: number, y: number, w: number, h: number) {
  if (!video.videoWidth || !video.videoHeight) return
  const scale = Math.min(w / video.videoWidth, h / video.videoHeight)
  const dw = video.videoWidth * scale
  const dh = video.videoHeight * scale
  context.drawImage(video, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
}

export function isRecordingSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function'
}

export function startClassRecording(getStreams: () => MediaStream[]): ClassRecorder {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Recording is not supported in this browser')

  const audioContext = new AudioContext()
  const destination = audioContext.createMediaStreamDestination()
  const videos = new Map<string, HTMLVideoElement>()
  const audioSources = new Map<string, MediaStreamAudioSourceNode>()

  // People can join, leave or start a screen share mid-recording, so the sources are refreshed.
  const sync = () => {
    const streams = getStreams()
    const ids = new Set(streams.map((stream) => stream.id))
    for (const stream of streams) {
      if (!videos.has(stream.id)) videos.set(stream.id, videoFor(stream))
      if (!audioSources.has(stream.id) && stream.getAudioTracks().length) {
        const source = audioContext.createMediaStreamSource(stream)
        source.connect(destination)
        audioSources.set(stream.id, source)
      }
    }
    for (const [id, video] of videos) {
      if (!ids.has(id)) {
        video.srcObject = null
        videos.delete(id)
      }
    }
    for (const [id, source] of audioSources) {
      if (!ids.has(id)) {
        source.disconnect()
        audioSources.delete(id)
      }
    }
  }

  // setInterval rather than requestAnimationFrame: it keeps running when the tab is in the background.
  const timer = window.setInterval(() => {
    sync()
    context.fillStyle = '#111315'
    context.fillRect(0, 0, WIDTH, HEIGHT)
    const tiles = [...videos.values()]
    const tileWidth = WIDTH / Math.max(1, tiles.length)
    tiles.forEach((video, index) => drawFitted(context, video, index * tileWidth, 0, tileWidth, HEIGHT))
  }, 1000 / 24)

  const output = new MediaStream([
    ...canvas.captureStream(24).getVideoTracks(),
    ...destination.stream.getAudioTracks(),
  ])
  const mimeType = pickMimeType()
  const recorder = new MediaRecorder(output, mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : undefined)
  const chunks: Blob[] = []
  recorder.ondataavailable = (event) => {
    if (event.data.size) chunks.push(event.data)
  }
  recorder.start(1_000)

  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          window.clearInterval(timer)
          for (const video of videos.values()) video.srcObject = null
          for (const track of output.getTracks()) track.stop()
          void audioContext.close()
          resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }))
        }
        if (recorder.state === 'inactive') recorder.onstop(new Event('stop'))
        else recorder.stop()
      }),
  }
}

export function downloadRecording(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${name.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').toLowerCase() || 'class'}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
