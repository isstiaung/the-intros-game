'use client'

import type { ClipState } from '@/game/types'
import { useClipClock } from '@/lib/useClip'

const R = 46
const CIRCUMFERENCE = 2 * Math.PI * R

interface Props {
  clip: ClipState | null
  serverNow: () => number
  round: number
  totalRounds: number
  size?: number
}

/** Tenths matter when the clip is nearly out; at fifteen or thirty seconds they are just noise. */
function readoutFor(remaining: number): string {
  return remaining >= 10_000 ? String(Math.ceil(remaining / 1000)) : (remaining / 1000).toFixed(1)
}

/**
 * The record is the clock. The arc closes as the clip runs out, and the disc
 * only turns while sound is actually coming out — so "paused" reads from across
 * a dark room without anyone squinting at a number.
 *
 * It keeps its own clock. Held by the page, the clock re-rendered the whole
 * page sixty times a second — scoreboard, hint and all — on the very device
 * that is decoding the music.
 */
export function Record({ clip, serverNow, round, totalRounds, size = 320 }: Props) {
  const elapsed = useClipClock(clip, serverNow)
  const limit = clip?.limitMs ?? 3000
  const progress = clip ? Math.min(1, elapsed / limit) : 0
  const remaining = Math.max(0, limit - elapsed)
  // Waiting for the first note looks like a cued record: no spin, no sound yet.
  const state = clip?.starting ? 'starting' : (clip?.status ?? 'cued')
  const readout = readoutFor(remaining)

  return (
    <div className="record" data-state={state} style={{ ['--size' as string]: `${size}px` }}>
      {/* Only the grooves turn. The label stays upright so the count stays readable. */}
      <div className="record__disc" />

      <div className="record__label">
        <div>
          <div className="record__count">{readout}</div>
          <div className="record__of">{state === 'ended' ? 'time' : state === 'starting' ? 'cueing' : 'seconds'}</div>
        </div>
      </div>

      <svg className="record__arc" viewBox="0 0 100 100" aria-hidden="true">
        <circle className="record__arc-track" cx="50" cy="50" r={R} />
        <circle
          className="record__arc-live"
          cx="50"
          cy="50"
          r={R}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
        />
      </svg>

      <span className="sr-only">
        Round {round + 1} of {totalRounds}. {readout} seconds left. Clip {state}.
      </span>
    </div>
  )
}

/** The countdown as a number alone, for screens with no room for the record. Keeps its own clock, as the record does. */
export function TimeLeft({ clip, serverNow }: { clip: ClipState; serverNow: () => number }) {
  const elapsed = useClipClock(clip, serverNow)
  return <>{(Math.max(0, clip.limitMs - elapsed) / 1000).toFixed(1)}s left</>
}
