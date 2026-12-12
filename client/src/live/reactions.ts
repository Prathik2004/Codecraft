/** Reactions anyone in a class can send. The server accepts exactly these. */
export const REACTIONS = ['👍', '👎', '✌️', '✋', '🤟', '❤️', '🎉', '😂'] as const
export type Reaction = (typeof REACTIONS)[number]

/** MediaPipe's built-in gestures and the reaction each one shows. */
export const GESTURE_REACTIONS: Record<string, Reaction> = {
  Thumb_Up: '👍',
  Thumb_Down: '👎',
  Victory: '✌️',
  Open_Palm: '✋',
  ILoveYou: '🤟',
}

export const GESTURE_HELP = '👍 thumbs up · 👎 thumbs down · ✌️ peace sign · ✋ open hand · 🤟 rock on'

/**
 * Turns a stream of per-frame gesture guesses into deliberate reactions. A gesture has to be held
 * (several frames in a row for half a second), there is a pause after each reaction, and the same
 * gesture only fires again after the hand changes, so waving around or talking with your hands does
 * not spray emoji.
 */
export class GestureStabilizer {
  private candidate: Reaction | null = null
  private since = 0
  private frames = 0
  private lastFiredAt = -Infinity
  private lastFired: Reaction | null = null
  private released = true

  private readonly options: { minScore: number; holdMs: number; minFrames: number; cooldownMs: number }

  constructor(options = { minScore: 0.65, holdMs: 500, minFrames: 3, cooldownMs: 3_000 }) {
    this.options = options
  }

  /** Feeds one frame's best guess; returns a reaction when one should be shown. */
  feed(gesture: string | null, score: number, now: number): Reaction | null {
    const reaction = gesture && score >= this.options.minScore ? (GESTURE_REACTIONS[gesture] ?? null) : null
    if (reaction !== this.lastFired) this.released = true
    if (reaction !== this.candidate) {
      this.candidate = reaction
      this.since = now
      this.frames = 0
    }
    if (!reaction) return null
    this.frames += 1
    const held = this.frames >= this.options.minFrames && now - this.since >= this.options.holdMs
    const rested = now - this.lastFiredAt >= this.options.cooldownMs
    if (!held || !rested || !this.released) return null
    this.lastFiredAt = now
    this.lastFired = reaction
    this.released = false
    return reaction
  }
}
