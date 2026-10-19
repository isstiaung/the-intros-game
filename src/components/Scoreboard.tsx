'use client'

import { useEffect, useRef, useState } from 'react'
import type { Player, RoundState } from '@/game/types'

interface Props {
  players: Player[]
  round: RoundState | null
  hostId: string
  /** In One Phone mode the host taps a name to award or dock. */
  onAward?: (playerId: string) => void
  onDock?: (playerId: string) => void
  /** In the lobby the host can drop a name they typed by mistake, or a stray. */
  onRemove?: (playerId: string) => void
  /** Greyed out while the room can't hear taps, so none are silently lost. */
  disabled?: boolean
}

export interface ScoreChange {
  amount: number
  /** Fresh per change, so a second −5 replays the animation rather than sitting still. */
  key: number
}

/**
 * Who just gained or lost points, for a moment after it happens.
 *
 * Every broadcast carries a fresh player list, so this compares scores rather
 * than objects and fires once per change. A restart or a new game moves
 * everyone at once; that is a reset, not news, and shows nothing.
 */
export function useScoreChanges(players: Player[]): Map<string, ScoreChange> {
  const previous = useRef<Map<string, number> | null>(null)
  const [changes, setChanges] = useState<Map<string, ScoreChange>>(new Map())
  // Owned by the component, not the effect: the next broadcast re-runs the
  // effect within moments, and must not cancel the chip it just put up.
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [])

  useEffect(() => {
    const before = previous.current
    const now = new Map(players.map((p) => [p.id, p.score]))
    previous.current = now
    if (!before) return

    const moved = players.filter((p) => before.has(p.id) && before.get(p.id) !== p.score)
    if (moved.length === 0 || moved.length > 2) return

    const stamp = Date.now()
    setChanges((current) => {
      const next = new Map(current)
      for (const p of moved) next.set(p.id, { amount: p.score - (before.get(p.id) ?? 0), key: stamp })
      return next
    })
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      setChanges((current) => {
        const next = new Map(current)
        for (const p of moved) if (next.get(p.id)?.key === stamp) next.delete(p.id)
        return next
      })
    }, 1400)
    timers.current.add(timer)
  }, [players])

  return changes
}

/** "+15" or "−5" rising off whatever it is attached to. */
export function ScoreChip({ change }: { change: ScoreChange | undefined }) {
  if (!change) return null
  return (
    <span key={change.key} className="chip" data-sign={change.amount > 0 ? 'up' : 'down'} aria-hidden="true">
      {change.amount > 0 ? `+${change.amount}` : `−${Math.abs(change.amount)}`}
    </span>
  )
}

export function Scoreboard({ players, round, hostId, onAward, onDock, onRemove, disabled }: Props) {
  const changes = useScoreChanges(players)

  if (!players.length) {
    return <p className="muted">Nobody on the board yet.</p>
  }

  const interactive = Boolean(onAward && onDock && round)
  /*
   * Ranked by score, except while the host is tapping. Sorting live moved a tab
   * the instant it was scored: dock the leader and the next player's −5 slid
   * under the same finger, and a double-tap docked the wrong person.
   */
  const ordered = interactive ? players : [...players].sort((a, b) => b.score - a.score)
  const top = Math.max(...players.map((p) => p.score))
  const buzzed = new Set(round?.buzzes.filter((b) => b.verdict === 'pending').map((b) => b.playerId))

  return (
    <div className="board">
      {ordered.map((player) => {
        const misses = round?.misses?.[player.id] ?? 0
        return (
          <div
            key={player.id}
            className="tab"
            // Nobody leads on nothing, or on a minus: "Nobody wins" under a gold tab read as a bug.
            data-lead={player.score === top && top > 0}
            data-buzzed={buzzed.has(player.id)}
            data-ghost={!player.claimed}
          >
            <span className="tab__dot" data-off={!player.connected && player.claimed} />
            <span className="tab__name">
              {player.name}
              {player.id === hostId ? ' ★' : ''}
            </span>
            <span className="tab__score">
              {player.score}
              <ScoreChip change={changes.get(player.id)} />
            </span>
            {misses > 0 && (
              <span className="tab__misses" title={`${misses} wrong this song`}>
                <span aria-hidden="true">✗</span>
                {misses > 1 ? misses : ''}
                <span className="sr-only">{misses} wrong this song</span>
              </span>
            )}

            {interactive && (
              <span className="row" style={{ gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn btn--go tab__btn"
                  disabled={disabled}
                  aria-label={`${player.name} got it`}
                  onClick={() => onAward?.(player.id)}
                >
                  Got it
                </button>
                <button
                  type="button"
                  className="btn btn--ghost tab__btn"
                  disabled={disabled}
                  aria-label={`${player.name} guessed wrong, minus 5`}
                  onClick={() => onDock?.(player.id)}
                >
                  −5
                </button>
              </span>
            )}

            {onRemove && player.id !== hostId && (
              <button
                type="button"
                className="btn btn--ghost tab__btn"
                disabled={disabled}
                aria-label={`Remove ${player.name}`}
                onClick={() => onRemove(player.id)}
              >
                ×
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
