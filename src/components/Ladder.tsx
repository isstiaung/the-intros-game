'use client'

import { LADDER } from '@/game/rules'

/** Shows how much the clue has grown, and what a right answer is now worth. */
export function Ladder({ stage }: { stage: number }) {
  return (
    <div className="ladder">
      {LADDER.map((rung, i) => (
        <span key={rung.ms} className="rung" data-on={i === stage} data-done={i < stage}>
          {rung.ms / 1000}s · {rung.points}
        </span>
      ))}
    </div>
  )
}
