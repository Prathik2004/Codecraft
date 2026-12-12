import type { WhiteboardOp } from './live-types'

type Stroke = Extract<WhiteboardOp, { type: 'stroke' }>

/** Draws one stroke; points are fractions of the board, so any canvas size works. */
export function drawStroke(context: CanvasRenderingContext2D, stroke: Stroke, width: number, height: number) {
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
