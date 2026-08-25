'use client'

import { LADDER } from '@/game/rules'

interface Props {
  stage: number
  /** Given on the host's screen: tap a longer rung to skip straight to it. */
  onJump?: (stage: number) => void
}

/** How far the clue has grown, and what a right answer is worth at each step. */
export function Ladder({ stage, onJump }: Props) {
  return (
    <div className="ladder">
      {LADDER.map((rung, i) => {
        const label = `${rung.ms / 1000}s · ${rung.points}`
        // Forward only: going back would raise the prize after the room had
        // already heard more of the song.
        const jumpable = Boolean(onJump) && i > stage

        return jumpable ? (
          <button
            key={rung.ms}
            type="button"
            className="rung rung--jump"
            onClick={() => onJump?.(i)}
            title={`Skip to ${rung.label} — worth ${rung.points}`}
          >
            {label}
          </button>
        ) : (
          <span key={rung.ms} className="rung" data-on={i === stage} data-done={i < stage}>
            {label}
          </span>
        )
      })}
    </div>
  )
}
