import { describe, expect, it } from 'vitest'
import { GestureStabilizer } from './reactions'

function run(stabilizer: GestureStabilizer, frames: Array<[string | null, number]>, start = 0, step = 200) {
  return frames.map(([gesture, score], index) => stabilizer.feed(gesture, score, start + index * step))
}

describe('GestureStabilizer', () => {
  it('fires once a gesture is held, then waits for a release and a cooldown', () => {
    const stabilizer = new GestureStabilizer()
    const thumbs: Array<[string, number]> = Array.from({ length: 10 }, () => ['Thumb_Up', 0.9])
    const fired = run(stabilizer, thumbs).filter(Boolean)
    expect(fired).toEqual(['👍'])
  })

  it('ignores quick flashes and unsure guesses', () => {
    const stabilizer = new GestureStabilizer()
    expect(run(stabilizer, [['Victory', 0.9], ['Victory', 0.9], [null, 0], ['Victory', 0.5], ['Victory', 0.5], ['Victory', 0.5]]).filter(Boolean)).toEqual([])
  })

  it('ignores gestures that have no reaction', () => {
    const stabilizer = new GestureStabilizer()
    expect(run(stabilizer, Array.from({ length: 8 }, () => ['Closed_Fist', 0.95] as [string, number])).filter(Boolean)).toEqual([])
  })

  it('allows a new reaction after the cooldown when the hand changed', () => {
    const stabilizer = new GestureStabilizer()
    const frames: Array<[string | null, number]> = [
      ...Array.from({ length: 4 }, () => ['Thumb_Up', 0.9] as [string, number]),
      ...Array.from({ length: 16 }, () => [null, 0] as [null, number]),
      ...Array.from({ length: 4 }, () => ['Open_Palm', 0.9] as [string, number]),
    ]
    expect(run(stabilizer, frames).filter(Boolean)).toEqual(['👍', '✋'])
  })
})
