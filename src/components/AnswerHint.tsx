'use client'

import { useMemo, useState } from 'react'
import { graphemes, HIDEABLE, hintTitle, revealOrder } from '@/lib/hint'

interface Props {
  title: string
  artist: string
}

/**
 * A graded peek at the answer, for a host who is playing too.
 *
 * Seeing the whole title spent the round. Most of the time the host only needs
 * enough to check a guess: the shape of the title, a letter or two, maybe the
 * artist. Each is its own tap, so they can stop the moment they can judge.
 * Remount per song (key it on the round) to cover everything again. The title
 * leaves off its trailing billing — "(feat. …)", '(From "…")' — for good.
 */
export function AnswerHint({ title, artist }: Props) {
  // By grapheme, not code point: a letter with its vowel sign, or an emoji with
  // its skin tone, is one character to the eye and one step to reveal.
  const chars = useMemo(() => graphemes(hintTitle(title)), [title])
  const order = useMemo(() => revealOrder(chars), [chars])
  const [open, setOpen] = useState(false)
  const [letters, setLetters] = useState(0)
  const [artistShown, setArtistShown] = useState(false)

  if (!open) {
    return (
      <div className="row" style={{ gap: '0.6rem' }}>
        <p className="muted tiny" style={{ margin: 0 }}>Answer hidden so you can play too.</p>
        <button
          type="button"
          className="btn btn--ghost"
          style={{ padding: '0.3rem 0.8rem', fontSize: '0.72rem' }}
          onClick={() => setOpen(true)}
        >
          Hint
        </button>
      </div>
    )
  }

  const shown = new Set(order.slice(0, letters))
  const complete = letters >= order.length

  return (
    <div className="hint stack" aria-live="polite">
      <p className="hint__title">
        {chars.map((c, i) => {
          const hidden = HIDEABLE.test(c) && !shown.has(i)
          return (
            <span key={i} className={hidden ? 'hint__blank' : c.trim() ? 'hint__char' : 'hint__gap'}>
              {hidden ? '_' : c}
            </span>
          )
        })}
      </p>
      <p className="muted tiny" style={{ margin: 0 }}>
        {artistShown ? (
          <>
            by <strong style={{ color: 'var(--bone)' }}>{artist}</strong>
          </>
        ) : (
          `${order.length} letters · ${letters} shown`
        )}
      </p>
      <div className="row" style={{ gap: '0.4rem' }}>
        {!complete && (
          <button type="button" className="rung rung--jump" onClick={() => setLetters((n) => n + 1)}>
            + Letter
          </button>
        )}
        {!artistShown && (
          <button type="button" className="rung rung--jump" onClick={() => setArtistShown(true)}>
            Artist
          </button>
        )}
        {(!complete || !artistShown) && (
          <button
            type="button"
            className="rung rung--jump"
            onClick={() => {
              setLetters(order.length)
              setArtistShown(true)
            }}
          >
            Everything
          </button>
        )}
      </div>
    </div>
  )
}
