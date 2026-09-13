'use client'

import { useCallback, useRef, useState } from 'react'
import { AXES, DECADES, LANGUAGES, type AxisId } from '@/game/categories'
import { ROUND_COUNTS } from '@/game/rules'
import { GENRES } from '@/game/genres'
import { searchArtists, searchPlaylists, type ArtistHit, type PlaylistHit } from '@/lib/spotify'
import { GenreCard } from '@/components/GenreCard'
import type { GenreOption } from '@/game/types'

interface Props {
  market: string
  /** The option currently settled on, so its card can carry the Start row. */
  pickedId: string | null
  onPick: (option: GenreOption) => void
  onStart: () => void
  /** Choosing four to put to the room is a multi-select with no Start row. */
  nominating?: boolean
  nominees?: string[]
  /** The whole option: a decade or playlist cannot be looked up by id later. */
  onToggleNominee?: (option: GenreOption) => void
  roundCount: number
  onRoundCount: (count: number) => void
}

type Level =
  | { at: 'axes' }
  | { at: 'list'; axis: AxisId }
  | {
      at: 'sources'
      axis: AxisId
      option: GenreOption
      shuffle: GenreOption | null
      /** The playlist search behind this subject, which refining rewrites. */
      query: string
      /** Genre or language layered on top, e.g. 1980s + Punjabi. */
      refined: GenreOption | null
    }

/** How many songs to line up. Capped at what the thinnest source can supply. */
function CountPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="row" style={{ gap: '0.4rem' }}>
      <span className="eyebrow">How many songs</span>
      {ROUND_COUNTS.map((n) => (
        <button
          key={n}
          type="button"
          className="rung"
          data-on={value === n}
          style={{ cursor: 'pointer' }}
          onClick={() => onChange(n)}
        >
          {n}
        </button>
      ))}
    </div>
  )
}

/**
 * Browsing Spotify rather than picking off a fixed list.
 *
 * Each axis narrows to a subject — an act, a decade, a language, a genre — and
 * the subject then offers a shuffle (where one is possible) alongside real
 * playlists. Search sits at every level as the way out when the taxonomy does
 * not have what someone wants.
 */
export function CategoryPicker({
  market, pickedId, onPick, onStart, nominating, nominees = [], onToggleNominee,
  roundCount, onRoundCount,
}: Props) {
  const [level, setLevel] = useState<Level>({ at: 'axes' })
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [artists, setArtists] = useState<ArtistHit[] | null>(null)
  const [playlists, setPlaylists] = useState<PlaylistHit[] | null>(null)
  const [more, setMore] = useState(false)
  const [nextOffset, setNextOffset] = useState(0)
  const [refining, setRefining] = useState<'genre' | 'language' | null>(null)
  /** The latest search wins; a slower earlier one must not land on top of it. */
  const searchSeq = useRef(0)

  const loadPlaylists = useCallback(
    async (q: string, offset = 0) => {
      const seq = ++searchSeq.current
      setBusy(true)
      const page = await searchPlaylists(q, market, offset).catch(() => ({ items: [], total: 0, next: offset }))
      if (seq !== searchSeq.current) return
      setPlaylists((prev) => (offset === 0 ? page.items : [...(prev ?? []), ...page.items]))
      // Paged by what Spotify handed over, not by what survived the thin-playlist
      // filter — the two differ, and paging by the latter repeated cards.
      setNextOffset(page.next)
      setMore(page.next < page.total)
      setBusy(false)
    },
    [market],
  )

  const openSubject = useCallback(
    (axis: AxisId, option: GenreOption, shuffle: GenreOption | null, playlistQuery: string) => {
      setLevel({ at: 'sources', axis, option, shuffle, query: playlistQuery, refined: null })
      setPlaylists(null)
      setRefining(null)
      void loadPlaylists(playlistQuery)
    },
    [loadPlaylists],
  )

  /** Layers a genre or language onto the subject, e.g. 1980s + Punjabi. */
  const refine = useCallback(
    (extra: GenreOption, term: string) => {
      setLevel((l) => (l.at === 'sources' ? { ...l, refined: extra, query: term } : l))
      setPlaylists(null)
      setRefining(null)
      void loadPlaylists(term)
    },
    [loadPlaylists],
  )

  const back = () => {
    setPlaylists(null)
    setArtists(null)
    setQuery('')
    setLevel((l) => (l.at === 'sources' ? { at: 'list', axis: l.axis } : { at: 'axes' }))
  }

  const card = (option: GenreOption, note?: string) => (
    <GenreCard
      key={option.id}
      emoji={option.emoji}
      label={option.label}
      note={note}
      picked={nominating ? nominees.includes(option.id) : pickedId === option.id}
      onPick={() => (nominating ? onToggleNominee?.(option) : onPick(option))}
      onGo={nominating ? undefined : onStart}
    />
  )

  /* Search is the escape hatch at every level. */
  const searchBar = (
    <form
      className="row"
      style={{ gap: '0.5rem' }}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!query.trim()) return
        if (level.at === 'list' && level.axis === 'artist') {
          setBusy(true)
          setArtists(await searchArtists(query, market).catch(() => []))
          setBusy(false)
        } else {
          setLevel({ at: 'axes' })
          void loadPlaylists(query)
        }
      }}
    >
      <input
        className="field grow"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          level.at === 'list' && level.axis === 'artist'
            ? 'Search for an act — “Oasis”, “A.R. Rahman”…'
            : 'Or search Spotify — “90s Bollywood”, “yacht rock”…'
        }
      />
      <button type="submit" className="btn btn--ghost" disabled={busy || !query.trim()}>
        {busy ? 'Looking…' : 'Search'}
      </button>
    </form>
  )

  return (
    <div className="stack">
      <div className="spread">
        <p className="eyebrow">
          {level.at === 'axes' && (nominating ? 'Choose four to put to the room' : 'What are we playing?')}
          {level.at === 'list' && AXES.find((a) => a.id === level.axis)?.label}
          {level.at === 'sources' && `${level.option.emoji} ${level.option.label}`}
        </p>
        {level.at !== 'axes' && (
          <button type="button" className="btn btn--ghost" style={{ padding: '0.3rem 0.8rem', fontSize: '0.7rem' }} onClick={back}>
            ← Back
          </button>
        )}
      </div>

      {level.at === 'axes' && (
        <>
          <div className="axes">
            {AXES.map((axis) => (
              <button
                key={axis.id}
                type="button"
                className="axis"
                onClick={() => {
                  setPlaylists(null)
                  setArtists(null)
                  setQuery('')
                  setLevel({ at: 'list', axis: axis.id })
                }}
              >
                <span className="axis__emoji">{axis.emoji}</span>
                <span className="axis__label">{axis.label}</span>
              </button>
            ))}
          </div>
          {searchBar}
          {playlists && (
            <div className="choices">
              {playlists.length === 0 ? (
                <p className="muted tiny">Nothing came back for that. Try different words.</p>
              ) : (
                playlists.map((h) =>
                  card(
                    { id: `playlist:${h.id}`, label: h.name, emoji: '🎧' },
                    `${h.owner}${h.tracks ? ` · ${h.tracks} songs` : ''}`,
                  ),
                )
              )}
            </div>
          )}
        </>
      )}

      {level.at === 'list' && (
        <>
          {level.axis === 'artist' && (
            <>
              {searchBar}
              <div className="choices">
                {(artists ?? []).map((a) => (
                  // Picking an act opens what you can play from it, rather than
                  // committing straight to a shuffle.
                  <GenreCard
                    key={a.id}
                    emoji="🎤"
                    label={a.name}
                    note={a.followers ? `${Intl.NumberFormat('en', { notation: 'compact' }).format(a.followers)} followers` : undefined}
                    onPick={() =>
                      openSubject(
                        'artist',
                        { id: `artist:${a.id}:${a.name}`, label: a.name, emoji: '🎤' },
                        { id: `artist:${a.id}:${a.name}`, label: a.name, emoji: '🎤' },
                        `${a.name} essentials`,
                      )
                    }
                  />
                ))}
              </div>
              {artists?.length === 0 && <p className="muted tiny">No acts by that name.</p>}
              {!artists && <p className="muted tiny">Search for an act to build a round from.</p>}
            </>
          )}

          {level.axis === 'decade' && (
            <div className="choices">
              {DECADES.map((d) => (
                <GenreCard
                  key={d.id}
                  emoji="📅"
                  label={d.label}
                  onPick={() =>
                    openSubject(
                      'decade',
                      { id: `decade:${d.from}-${d.to}`, label: d.label, emoji: '📅' },
                      { id: `decade:${d.from}-${d.to}`, label: d.label, emoji: '📅' },
                      `${d.label} hits`,
                    )
                  }
                />
              ))}
            </div>
          )}

          {level.axis === 'language' && (
            <div className="choices">
              {LANGUAGES.map((l) => (
                <GenreCard
                  key={l.id}
                  emoji={l.emoji}
                  label={l.label}
                  onPick={() =>
                    openSubject('language', { id: `lang:${l.id}`, label: l.label, emoji: l.emoji }, null, l.query)
                  }
                />
              ))}
            </div>
          )}

          {level.axis === 'genre' && (
            <div className="choices">
              {GENRES.map((g) => (
                <GenreCard
                  key={g.id}
                  emoji={g.emoji}
                  label={g.label}
                  picked={nominating ? nominees.includes(g.id) : undefined}
                  onPick={() =>
                    nominating
                      ? onToggleNominee?.({ id: g.id, label: g.label, emoji: g.emoji })
                      : openSubject(
                          'genre',
                          { id: g.id, label: g.label, emoji: g.emoji },
                          { id: g.id, label: g.label, emoji: g.emoji },
                          `${g.label} hits`,
                        )
                  }
                />
              ))}
            </div>
          )}
        </>
      )}

      {level.at === 'sources' && (
        <>
          <CountPicker value={roundCount} onChange={onRoundCount} />

          {level.shuffle && !level.refined && (
            <>
              <p className="eyebrow">Straight from Spotify</p>
              <div className="choices">
                {card(
                  { ...level.shuffle, label: `Shuffle ${level.option.label}`, emoji: '🔀' },
                  level.axis === 'genre' ? 'Curated acts, their best-known songs' : 'Most popular first',
                )}
              </div>
            </>
          )}

          {/* Decades are the axis people want to cross with something else —
              1980s Punjabi, 1990s hip hop — so offer that here. */}
          {level.axis === 'decade' && (
            <>
              <div className="row" style={{ gap: '0.4rem' }}>
                <span className="eyebrow">Narrow it down</span>
                {(['genre', 'language'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className="rung rung--jump"
                    onClick={() => setRefining((r) => (r === kind ? null : kind))}
                  >
                    + {kind === 'genre' ? 'Genre' : 'Language'}
                  </button>
                ))}
                {level.refined && (
                  <button
                    type="button"
                    className="rung rung--jump"
                    onClick={() => refine({ id: '', label: '', emoji: '' }, `${level.option.label} hits`)}
                  >
                    clear “{level.refined.label}”
                  </button>
                )}
              </div>

              {refining && (
                <div className="choices">
                  {(refining === 'genre' ? GENRES : LANGUAGES).map((item) => (
                    <GenreCard
                      key={item.id}
                      emoji={'emoji' in item ? item.emoji : '🗣️'}
                      label={item.label}
                      onPick={() =>
                        refine(
                          { id: item.id, label: item.label, emoji: item.emoji },
                          `${level.option.label} ${item.label}`,
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </>
          )}

          <p className="eyebrow">
            {busy && !playlists ? 'Finding playlists…' : level.refined?.label
              ? `${level.option.label} · ${level.refined.label}`
              : 'Or a playlist'}
          </p>
          <div className="choices">
            {(playlists ?? []).map((h) =>
              card(
                { id: `playlist:${h.id}`, label: h.name, emoji: '🎧' },
                `${h.owner}${h.tracks ? ` · ${h.tracks} songs` : ''}`,
              ),
            )}
          </div>
          {more && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => void loadPlaylists(level.query, nextOffset)}
            >
              {busy ? 'Loading…' : 'Show more playlists'}
            </button>
          )}
          {playlists?.length === 0 && !busy && <p className="muted tiny">No playlists for that. The shuffle still works.</p>}
          {searchBar}
        </>
      )}
    </div>
  )
}
