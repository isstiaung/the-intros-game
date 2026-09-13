'use client'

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
}

export function Scoreboard({ players, round, hostId, onAward, onDock, onRemove }: Props) {
  if (!players.length) {
    return <p className="muted">Nobody on the board yet.</p>
  }

  const ranked = [...players].sort((a, b) => b.score - a.score)
  const top = ranked[0]?.score ?? 0
  const buzzed = new Set(round?.buzzes.filter((b) => b.verdict === 'pending').map((b) => b.playerId))
  const interactive = Boolean(onAward && onDock && round)

  return (
    <div className="board">
      {ranked.map((player) => (
        <div
          key={player.id}
          className="tab"
          data-lead={player.score === top && top !== 0}
          data-buzzed={buzzed.has(player.id)}
          data-out={round?.lockedOut.includes(player.id) ?? false}
          data-ghost={!player.claimed}
        >
          <span className="tab__dot" data-off={!player.connected && player.claimed} />
          <span className="tab__name">
            {player.name}
            {player.id === hostId ? ' ★' : ''}
          </span>
          <span className="tab__score">{player.score}</span>

          {interactive && (
            <span className="row" style={{ gap: '0.25rem' }}>
              <button
                type="button"
                className="btn btn--go"
                style={{ padding: '0.25rem 0.6rem', fontSize: '0.72rem' }}
                onClick={() => onAward?.(player.id)}
              >
                Got it
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                style={{ padding: '0.25rem 0.6rem', fontSize: '0.72rem' }}
                onClick={() => onDock?.(player.id)}
              >
                −5
              </button>
            </span>
          )}

          {onRemove && player.id !== hostId && (
            <button
              type="button"
              className="btn btn--ghost"
              style={{ padding: '0.25rem 0.6rem', fontSize: '0.72rem' }}
              aria-label={`Remove ${player.name}`}
              onClick={() => onRemove(player.id)}
            >
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
