import { describe, expect, it } from 'vitest'
import { resolveLiveSocketUrl } from './live-url'

describe('resolveLiveSocketUrl', () => {
  it('uses VITE_LIVE_URL when it is set', () => {
    expect(resolveLiveSocketUrl('https://live.example.com', 'https://api.example.com/api/v1')).toBe('https://live.example.com')
  })
  it('falls back to the API host', () => {
    expect(resolveLiveSocketUrl(undefined, 'https://codecraft.pntr.dev/api/v1')).toBe('https://codecraft.pntr.dev')
  })
  it('uses the page origin for a relative API URL', () => {
    expect(resolveLiveSocketUrl(undefined, '/api/v1')).toBeUndefined()
  })
})
