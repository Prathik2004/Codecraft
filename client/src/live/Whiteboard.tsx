import { Eraser, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { WhiteboardOp } from './live-types'

const COLORS = ['#1f2933', '#1985a1', '#d64545', '#2f9e44', '#f08c00']
const SEND_EVERY_MS = 60

type Stroke = Extract<WhiteboardOp, { type: 'stroke' }>

interface Props {
  ops: WhiteboardOp[]
  canClear: boolean
  onDraw: (op: WhiteboardOp) => void
  subscribe: (listener: (op: WhiteboardOp) => void) => () => void
}

function drawStroke(context: CanvasRenderingContext2D, stroke: Stroke, width: number, height: number) {
  if (!stroke.points.length) return
  context.strokeStyle = stroke.color
  context.lineWidth = stroke.width
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.beginPath()
  const [first, ...rest] = stroke.points
  context.moveTo(first[0] * width, first[1] * height)
  if (!rest.length) context.lineTo(first[0] * width + 0.1, first[1] * height)
  for (const [x, y] of rest) context.lineTo(x * width, y * height)
  context.stroke()
}

/**
 * A shared whiteboard. Points are stored as fractions of the board's size, so the drawing lines up on
 * any screen. Strokes are sent in small pieces while drawing, so the other person sees them live.
 */
export function Whiteboard({ ops, canClear, onDraw, subscribe }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const opsRef = useRef(ops)
  const [color, setColor] = useState(COLORS[0])
  const [erasing, setErasing] = useState(false)
  const drawing = useRef<{ id: string; points: [number, number][]; last: [number, number] | null; sentAt: number } | null>(null)

  const redraw = () => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    for (const op of opsRef.current) {
      if (op.type === 'stroke') drawStroke(context, op, canvas.width, canvas.height)
    }
  }

  // Keep the canvas's pixel size equal to its on-screen size (times the screen's pixel density).
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const resize = () => {
      const ratio = window.devicePixelRatio || 1
      const rect = canvas.getBoundingClientRect()
      canvas.width = Math.max(1, Math.round(rect.width * ratio))
      canvas.height = Math.max(1, Math.round(rect.height * ratio))
      redraw()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    opsRef.current = ops
    redraw()
  }, [ops])

  useEffect(
    () =>
      subscribe((op) => {
        const canvas = canvasRef.current
        const context = canvas?.getContext('2d')
        if (!canvas || !context) return
        if (op.type === 'clear') redraw()
        else drawStroke(context, op, canvas.width, canvas.height)
      }),
    [subscribe],
  )

  const pointFrom = (event: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect()
    const clamp = (value: number) => Math.min(1, Math.max(0, value))
    return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)]
  }

  const flush = (force = false) => {
    const current = drawing.current
    if (!current || !current.points.length) return
    if (!force && Date.now() - current.sentAt < SEND_EVERY_MS) return
    const ratio = window.devicePixelRatio || 1
    const op: Stroke = {
      type: 'stroke',
      id: current.id,
      color: erasing ? '#ffffff' : color,
      width: Math.round((erasing ? 24 : 3) * ratio),
      points: current.last ? [current.last, ...current.points] : current.points,
    }
    current.last = current.points[current.points.length - 1]
    current.points = []
    current.sentAt = Date.now()
    onDraw(op)
  }

  return (
    <div className="live-whiteboard">
      <div className="live-whiteboard-tools" role="toolbar" aria-label="Whiteboard tools">
        {COLORS.map((swatch) => (
          <button
            key={swatch}
            type="button"
            className={`live-swatch${!erasing && color === swatch ? ' is-active' : ''}`}
            style={{ background: swatch }}
            aria-label={`Draw in ${swatch}`}
            aria-pressed={!erasing && color === swatch}
            onClick={() => {
              setColor(swatch)
              setErasing(false)
            }}
          />
        ))}
        <button
          type="button"
          className={`live-tool${erasing ? ' is-active' : ''}`}
          aria-pressed={erasing}
          aria-label="Eraser"
          title="Eraser"
          onClick={() => setErasing((value) => !value)}
        >
          <Eraser size={16} />
        </button>
        {canClear && (
          <button
            type="button"
            className="live-tool"
            aria-label="Clear the whiteboard"
            title="Clear the whiteboard"
            onClick={() => onDraw({ type: 'clear' })}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
      <canvas
        ref={canvasRef}
        className="live-whiteboard-canvas"
        aria-label="Shared whiteboard"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          drawing.current = {
            id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            points: [pointFrom(event)],
            last: null,
            sentAt: 0,
          }
          flush(true)
        }}
        onPointerMove={(event) => {
          if (!drawing.current) return
          drawing.current.points.push(pointFrom(event))
          if (drawing.current.points.length >= 400) flush(true)
          else flush()
        }}
        onPointerUp={() => {
          flush(true)
          drawing.current = null
        }}
        onPointerCancel={() => {
          flush(true)
          drawing.current = null
        }}
      />
    </div>
  )
}
