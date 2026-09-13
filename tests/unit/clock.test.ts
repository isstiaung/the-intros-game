import { expect, test } from '@playwright/test'
import { elapsedFrom } from '@/lib/useClip'
import type { ClipState } from '@/game/types'

const clip = (over: Partial<ClipState> = {}): ClipState => ({
  status: 'playing',
  elapsedMs: 0,
  since: 1_000_000,
  limitMs: 3000,
  ...over,
})

test.describe('the clip clock', () => {
  test('counts from the server stamp while playing', () => {
    expect(elapsedFrom(clip(), 1_001_200)).toBe(1200)
  })

  test('holds still while paused', () => {
    expect(elapsedFrom(clip({ status: 'paused', elapsedMs: 900 }), 9_999_999)).toBe(900)
  })

  test('never runs past the rung', () => {
    expect(elapsedFrom(clip(), 1_100_000)).toBe(3000)
  })

  test('keeps moving when our estimate of the server clock runs behind', () => {
    // The regression: a negative reading clamped to zero and froze the countdown.
    const now = Date.now()
    const arrived = now - 700
    const estimateBehind = now - 800
    const elapsed = elapsedFrom(clip({ since: now }), estimateBehind, arrived)
    expect(elapsed).toBeGreaterThanOrEqual(700)
    expect(elapsed).toBeLessThan(800)
  })
})
