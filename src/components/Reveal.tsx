'use client'

import type { Player, Track } from '@/game/types'

interface Props {
  track: Track
  winner?: Player | null
  awarded?: number | null
}

export function Reveal({ track, winner, awarded }: Props) {
  return (
    <div className="reveal slam">
      {track.artwork && (
        // Hotlinked straight from Apple, the same as the audio. Nothing re-hosted.
        // eslint-disable-next-line @next/next/no-img-element
        <img className="reveal__art" src={track.artwork} alt="" />
      )}
      <div className="stack grow" style={{ gap: '0.4rem', minWidth: '220px' }}>
        <p className="eyebrow">It was</p>
        <h2 className="reveal__title">{track.name}</h2>
        <p className="reveal__artist">{track.artist}</p>
        <p className="muted tiny">
          {[track.album, track.year].filter(Boolean).join(' · ')}
        </p>
        {winner ? (
          <p className="pill pill--go" style={{ alignSelf: 'flex-start', marginTop: '0.3rem' }}>
            {winner.name} takes {awarded ?? 0}
          </p>
        ) : (
          <p className="pill" style={{ alignSelf: 'flex-start', marginTop: '0.3rem' }}>
            Nobody got it
          </p>
        )}
      </div>
    </div>
  )
}
