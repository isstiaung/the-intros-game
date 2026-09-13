'use client'

import { useEffect, useRef, useState } from 'react'

interface Props {
  emoji: string
  label: string
  note?: string
  picked?: boolean
  won?: boolean
  onPick: () => void
  /** Omitted where picking is a multi-select and there is nowhere to go yet. */
  onGo?: () => void
}

/**
 * A genre card that becomes its own next step.
 *
 * Choosing used to light the card up and reveal a button further down the page,
 * which is easy to miss and leaves you hunting. Picking now grows a Start row
 * inside the card you just touched, so the thing you acted on is the thing that
 * carries you forward.
 *
 * Titles sit on one line so every card is the same size; a title too long for
 * the card glides sideways instead of wrapping. It moves by transform inside a
 * clipped box — there is no horizontal scroll region, so a thumb dragging the
 * page up and down never catches on it.
 */
export function GenreCard({ emoji, label, note, picked, won, onPick, onGo }: Props) {
  const ready = Boolean(picked && onGo)
  const titleRef = useRef<HTMLSpanElement>(null)
  const [overflow, setOverflow] = useState(0)

  useEffect(() => {
    const el = titleRef.current
    if (!el || !el.parentElement) return
    const box = el.parentElement
    const measure = () => setOverflow(Math.max(0, el.scrollWidth - box.clientWidth))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    return () => watch.disconnect()
  }, [label])

  const glide = overflow > 0
  // Roughly 40px a second, plus a pause at each end, so long names stay readable.
  const style = glide
    ? ({ '--glide': `${-(overflow + 12)}px`, '--glide-time': `${4 + overflow / 40}s` } as React.CSSProperties)
    : undefined

  return (
    <div className="choice" data-picked={picked} data-won={won} data-ready={ready}>
      <button type="button" className="choice__face" onClick={onPick} aria-pressed={picked}>
        <span className="choice__emoji">{emoji}</span>
        <span className="choice__title" data-glide={glide} style={style} title={glide ? label : undefined}>
          <span ref={titleRef} className="choice__label">{label}</span>
        </span>
        {note && <span className="choice__tally">{note}</span>}
      </button>

      {ready && (
        <button type="button" className="choice__go" onClick={onGo}>
          Start <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  )
}
