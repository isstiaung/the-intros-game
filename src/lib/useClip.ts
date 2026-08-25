'use client'

import { useEffect, useState } from 'react'
import type { ClipState } from '@/game/types'

/** Where the clip is right now, from the server's clock rather than ours. */
export function elapsedFrom(clip: ClipState, now: number, seenAt?: number): number {
  if (clip.status !== 'playing') return Math.max(0, Math.min(clip.elapsedMs, clip.limitMs))

  const fromServer = clip.elapsedMs + (now - clip.since)

  /*
   * Our estimate of the server's clock can be off by a few hundred
   * milliseconds. If it runs behind, fromServer goes negative, clamps to zero,
   * and the countdown sits frozen at full until real time catches up — which on
   * a three-second clue is most of the clue.
   *
   * Time since this state reached us is a floor that always advances: the state
   * cannot have arrived before it was stamped. Taking the later of the two
   * keeps the countdown honest and moving whatever the offset does.
   */
  const fromArrival = seenAt === undefined ? fromServer : clip.elapsedMs + (Date.now() - seenAt)
  return Math.max(0, Math.min(Math.max(fromServer, fromArrival), clip.limitMs))
}

/** Ticks the countdown on animation frames while the clip runs. */
export function useClipClock(clip: ClipState | null, serverNow: () => number): number {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!clip) {
      setElapsed(0)
      return
    }
    // Stamped when this clip state arrived, as the floor the countdown cannot
    // fall below however wrong our idea of the server's clock is.
    const seenAt = Date.now()
    let frame = 0
    const tick = () => {
      setElapsed(elapsedFrom(clip, serverNow(), seenAt))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [clip, serverNow])

  return elapsed
}
