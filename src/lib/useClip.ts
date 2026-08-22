'use client'

import { useEffect, useState } from 'react'
import type { ClipState } from '@/game/types'

/** Where the clip is right now, from the server's clock rather than ours. */
export function elapsedFrom(clip: ClipState, now: number): number {
  const raw = clip.status === 'playing' ? clip.elapsedMs + (now - clip.since) : clip.elapsedMs
  return Math.max(0, Math.min(raw, clip.limitMs))
}

/** Ticks the countdown on animation frames while the clip runs. */
export function useClipClock(clip: ClipState | null, serverNow: () => number): number {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!clip) {
      setElapsed(0)
      return
    }
    let frame = 0
    const tick = () => {
      setElapsed(elapsedFrom(clip, serverNow()))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [clip, serverNow])

  return elapsed
}
