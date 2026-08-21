'use client'

import type { ClipState } from '@/game/types'

const R = 46
const CIRCUMFERENCE = 2 * Math.PI * R

interface Props {
  clip: ClipState | null
  elapsed: number
  round: number
  totalRounds: number
  size?: number
}

/**
 * The record is the clock. The arc closes as the clip runs out, and the disc
 * only turns while sound is actually coming out — so "paused" reads from across
 * a dark room without anyone squinting at a number.
 */
export function Record({ clip, elapsed, round, totalRounds, size = 320 }: Props) {
  const limit = clip?.limitMs ?? 3000
  const progress = clip ? Math.min(1, elapsed / limit) : 0
  const remaining = Math.max(0, limit - elapsed)
  const state = clip?.status ?? 'cued'

  return (
    <div className="record" data-state={state} style={{ ['--size' as string]: `${size}px` }}>
      {/* Only the grooves turn. The label stays upright so the count stays readable. */}
      <div className="record__disc" />

      <div className="record__label">
        <div>
          <div className="record__count">{(remaining / 1000).toFixed(1)}</div>
          <div className="record__of">{state === 'ended' ? 'time' : 'seconds'}</div>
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
        Round {round + 1} of {totalRounds}. {(remaining / 1000).toFixed(1)} seconds left. Clip {state}.
      </span>
    </div>
  )
}
