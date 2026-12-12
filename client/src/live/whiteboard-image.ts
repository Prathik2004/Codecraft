import type { WhiteboardOp } from './live-types'
import { drawStroke } from './whiteboard-draw'

const MAX_CHARS = 900_000

/**
 * Draws the whiteboard into an image for the class history, from the strokes themselves, so it works
 * even when the board isn't on screen. Shrinks the picture if needed to stay under the upload limit.
 */
export function renderWhiteboardImage(ops: WhiteboardOp[]): string | null {
  const strokes = ops.filter((op): op is Extract<WhiteboardOp, { type: 'stroke' }> => op.type === 'stroke')
  if (!strokes.length) return null
  for (const [width, quality] of [[1600, 0.85], [1280, 0.75], [960, 0.6], [640, 0.5]] as const) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = Math.round((width * 9) / 16)
    const context = canvas.getContext('2d')
    if (!context) return null
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    for (const stroke of strokes) drawStroke(context, { ...stroke, width: Math.max(1, (stroke.width * width) / 1600) }, canvas.width, canvas.height)
    let image = canvas.toDataURL('image/webp', quality)
    // Safari can't make WebP and falls back to PNG.
    if (!image.startsWith('data:image/webp')) image = canvas.toDataURL('image/jpeg', quality)
    if (image.length <= MAX_CHARS) return image
  }
  return null
}
