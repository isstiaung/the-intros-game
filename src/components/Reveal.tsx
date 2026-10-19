'use client'

import type { Player, Track } from '@/game/types'

interface Props {
  track: Track
  winner?: Player | null
  awarded?: number | null
}

/** Live recordings and features can run past a hundred characters; the display face steps down for them. */
function titleLength(name: string): 'long' | 'longer' | undefined {
  const length = Array.from(name).length
  return length > 60 ? 'longer' : length > 32 ? 'long' : undefined
}

export function Reveal({ track, winner, awarded }: Props) {
  return (
    <div className="reveal slam">
      {track.artwork && (
        // Hotlinked straight from Apple, the same as the audio. Nothing re-hosted.
        // eslint-disable-next-line @next/next/no-img-element
        <img className="reveal__art" src={track.artwork} alt="" />
      )}
      {/*
        A fixed basis rather than the title's width, so a long title wraps in
        place instead of dropping the whole column under the artwork. Whether
        the two sit side by side now depends on the screen, never the song:
        under the artwork on a phone, where the title wants the full width.
      */}
      <div className="stack" style={{ gap: '0.4rem', flex: '1 1 240px', minWidth: 0 }}>
        <p className="eyebrow">It was</p>
        <h2 className="reveal__title" data-length={titleLength(track.name)}>{track.name}</h2>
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
