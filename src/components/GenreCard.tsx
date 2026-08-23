'use client'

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
 */
export function GenreCard({ emoji, label, note, picked, won, onPick, onGo }: Props) {
  const ready = Boolean(picked && onGo)

  return (
    <div className="choice" data-picked={picked} data-won={won} data-ready={ready}>
      <button type="button" className="choice__face" onClick={onPick} aria-pressed={picked}>
        <span className="choice__emoji">{emoji}</span>
        <span className="choice__label">{label}</span>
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
