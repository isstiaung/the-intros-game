'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AXES, DECADES, LANGUAGES, type AxisId } from '@/game/categories'
import { ROUND_COUNTS } from '@/game/rules'
import { GENRES } from '@/game/genres'
import { searchArtists, searchPlaylists, SpotifyError, type ArtistHit, type PlaylistHit } from '@/lib/spotify'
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

/** Where the host had got to in the browse. */
interface Browse {
  level: Level
  query: string
  artists: ArtistHit[] | null
  playlists: PlaylistHit[] | null
  more: boolean
  nextOffset: number
}

/**
 * Kept across remounts for as long as the page is open. A failed queue build
 * drops the room back to the genres, which remounts this picker, and starting
 * over at the top lost the host's place just when they wanted the next
 * playlist along. Held in memory, not storage: it is a convenience, and nobody
 * else needs it.
 */
let remembered: Browse | null = null

/** A search that failed, told apart from one that found nothing. */
function failureCopy(err: unknown): string {
  return err instanceof SpotifyError && err.kind === 'expired'
    ? 'Spotify ended the session. Link it again above, then search again.'
    : 'Couldn’t reach Spotify, so that search didn’t happen. Check the connection and try again.'
}

/** How many songs to line up. Capped at what the thinnest source can supply. */
function CountPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const label = useId()
  return (
    <div className="row" style={{ gap: '0.4rem' }} role="group" aria-labelledby={label}>
      <span id={label} className="eyebrow">How many songs</span>
      {ROUND_COUNTS.map((n) => (
        <button
          key={n}
          type="button"
          className="rung count"
          data-on={value === n}
          aria-pressed={value === n}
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
  const [level, setLevel] = useState<Level>(() => remembered?.level ?? { at: 'axes' })
  const [query, setQuery] = useState(() => remembered?.query ?? '')
  const [busy, setBusy] = useState(false)
  const [artists, setArtists] = useState<ArtistHit[] | null>(() => remembered?.artists ?? null)
  const [playlists, setPlaylists] = useState<PlaylistHit[] | null>(() => remembered?.playlists ?? null)
  const [more, setMore] = useState(() => remembered?.more ?? false)
  const [nextOffset, setNextOffset] = useState(() => remembered?.nextOffset ?? 0)
  const [refining, setRefining] = useState<'genre' | 'language' | null>(null)
  /**
   * Why the last search came back empty-handed, when the answer wasn't "there
   * is nothing". Failures used to read as "Nothing came back for that", and
   * sent hosts off rewording a search that had never reached Spotify.
   */
  const [failed, setFailed] = useState<{ message: string; retry: () => void } | null>(null)
  /** The latest search wins; a slower earlier one must not land on top of it. */
  const searchSeq = useRef(0)

  useEffect(() => {
    remembered = { level, query, artists, playlists, more, nextOffset }
  }, [level, query, artists, playlists, more, nextOffset])

  const loadPlaylists = useCallback(
    async (q: string, offset = 0) => {
      const seq = ++searchSeq.current
      setBusy(true)
      setFailed(null)
      try {
        const page = await searchPlaylists(q, market, offset)
        if (seq !== searchSeq.current) return
        setPlaylists((prev) => (offset === 0 ? page.items : [...(prev ?? []), ...page.items]))
        // Paged by what Spotify handed over, not by what survived the thin-playlist
        // filter — the two differ, and paging by the latter repeated cards.
        setNextOffset(page.next)
        setMore(page.next < page.total)
      } catch (err) {
        if (seq !== searchSeq.current) return
        // A first page that failed is not an empty one. A later page keeps
        // what is already showing, and Show more can ask again.
        if (offset === 0) setPlaylists(null)
        setFailed({ message: failureCopy(err), retry: () => void loadPlaylists(q, offset) })
      } finally {
        if (seq === searchSeq.current) setBusy(false)
      }
    },
    [market],
  )

  const findArtists = async (q: string) => {
    const seq = ++searchSeq.current
    setBusy(true)
    setFailed(null)
    try {
      const hits = await searchArtists(q, market)
      if (seq === searchSeq.current) setArtists(hits)
    } catch (err) {
      if (seq !== searchSeq.current) return
      setArtists(null)
      setFailed({ message: failureCopy(err), retry: () => void findArtists(q) })
    } finally {
      if (seq === searchSeq.current) setBusy(false)
    }
  }

  // Picking up where the host left off: a list that never arrived, or failed,
  // is asked for again rather than left blank.
  useEffect(() => {
    if (level.at === 'sources' && !playlists) void loadPlaylists(level.query)
    // Once, on mount; later changes load through their own handlers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openSubject = useCallback(
    (axis: AxisId, option: GenreOption, shuffle: GenreOption | null, playlistQuery: string) => {
      setLevel({ at: 'sources', axis, option, shuffle, query: playlistQuery, refined: null })
      setPlaylists(null)
      setRefining(null)
      void loadPlaylists(playlistQuery)
    },
    [loadPlaylists],
  )

  /**
   * Layers a genre or language onto the subject, e.g. 1980s + Punjabi, or
   * takes it off again with null. Clearing used to pass an empty option,
   * which still counted as a refinement and left a `clear “”` button behind.
   */
  const refine = useCallback(
    (extra: GenreOption | null, term: string) => {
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
    setFailed(null)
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
          await findArtists(query)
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
        aria-label={level.at === 'list' && level.axis === 'artist' ? 'Search for an act' : 'Search Spotify for playlists'}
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

  const failure = failed && (
    <div className="notice row" role="status" style={{ gap: '0.6rem' }}>
      <span className="tiny grow">{failed.message}</span>
      <button
        type="button"
        className="btn btn--ghost"
        style={{ padding: '0.3rem 0.8rem', fontSize: '0.7rem' }}
        disabled={busy}
        onClick={failed.retry}
      >
        Try again
      </button>
    </div>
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
                  setFailed(null)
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
          {failure}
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
              {failure}
              {artists?.length === 0 && <p className="muted tiny">No acts by that name.</p>}
              {!artists && !failed && <p className="muted tiny">Search for an act to build a round from.</p>}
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
                    // It opens a list beneath, so it says whether that list is open.
                    aria-expanded={refining === kind}
                    onClick={() => setRefining((r) => (r === kind ? null : kind))}
                  >
                    + {kind === 'genre' ? 'Genre' : 'Language'}
                  </button>
                ))}
                {level.refined && (
                  <button
                    type="button"
                    className="rung rung--jump"
                    onClick={() => refine(null, `${level.option.label} hits`)}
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
          {failure}
          {playlists?.length === 0 && !busy && !failed && (
            <p className="muted tiny">No playlists for that. The shuffle still works.</p>
          )}
          {searchBar}
        </>
      )}
    </div>
  )
}
