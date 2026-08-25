'use client'

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GENRES } from '@/game/genres'
import { LADDER, MODES, MODE_COPY, isLastRung, pointsAtStage, type Mode } from '@/game/rules'
import { GenreCard } from '@/components/GenreCard'
import { Ladder } from '@/components/Ladder'
import { Record as RecordClock } from '@/components/Record'
import { Reveal } from '@/components/Reveal'
import { Scoreboard } from '@/components/Scoreboard'
import { useClipClock } from '@/lib/useClip'
import { useSpotify, useSpotifyPlayback } from '@/lib/useSpotify'
import { buildQueue, searchPlaylists, tracksFromPlaylist, type PlaylistHit } from '@/lib/spotify'
import { SpotifyGate } from '@/components/SpotifyGate'
import { GENRE_BY_ID } from '@/game/genres'
import { ROUNDS_PER_GAME } from '@/game/rules'
import { readIdentity, useRoom } from '@/lib/useRoom'

export default function HostPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params)
  const roomCode = code.toUpperCase()

  const [name, setName] = useState('Host')
  const [flash, setFlash] = useState(false)
  const [nominees, setNominees] = useState<string[]>([])
  const [rosterName, setRosterName] = useState('')
  const [peeked, setPeeked] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<PlaylistHit[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [stopping, setStopping] = useState(false)

  useEffect(() => setName(readIdentity().name || 'Host'), [])

  const onBuzz = useCallback(() => {
    setFlash(true)
    setTimeout(() => setFlash(false), 450)
  }, [])

  const { view, status, send, serverNow } = useRoom({ code: roomCode, name, asHost: true, onBuzz })
  const round = view?.round ?? null
  const elapsed = useClipClock(round?.clip ?? null, serverNow)

  const handleEnded = useCallback(() => send({ t: 'clipEnded' }), [send])
  const handleStarted = useCallback(() => send({ t: 'clipStarted' }), [send])

  // The host is the only device that makes a sound, so one Premium account
  // covers the whole room and players never sign into anything.
  const spotify = useSpotify(true)
  useSpotifyPlayback({
    deviceId: spotify.deviceId,
    track: view?.track ?? null,
    clip: round?.clip ?? null,
    roundKey: `${round?.index ?? -1}:${round?.stage ?? -1}:${round?.take ?? 0}`,
    serverNow,
    onEnded: handleEnded,
    getPlaybackState: spotify.getPlaybackState,
    onStarted: handleStarted,
  })

  // A new song (or a longer clue) puts the cover back.
  const roundStage = `${view?.round?.index ?? -1}:${view?.round?.stage ?? -1}`
  useEffect(() => setPeeked(false), [roundStage])

  const mode = view?.mode ?? 'one-phone'
  const copy = MODE_COPY[mode]
  const players = view?.players ?? []
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])

  const pending = round?.buzzes.filter((b) => b.verdict === 'pending') ?? []
  const canPlay = round && round.clip.status !== 'ended' && round.clip.status !== 'playing'

  // Built here, with the host's own token, and handed straight to the room —
  // no access token ever reaches the server and nothing is stored anywhere.
  const buildingRef = useRef<string | null>(null)
  useEffect(() => {
    if (view?.phase !== 'loading' || !view.chosenGenre) return
    const key = `${view.chosenGenre.id}:${view.round?.index ?? 0}`
    if (buildingRef.current === key) return
    buildingRef.current = key

    const market = spotify.user?.country ?? 'US'
    const chosen = view.chosenGenre
    const playlistId = chosen.id.startsWith('playlist:') ? chosen.id.slice('playlist:'.length) : null
    const genre = playlistId ? null : GENRE_BY_ID.get(chosen.id)
    if (!playlistId && !genre) return

    const work = playlistId
      ? tracksFromPlaylist(playlistId, ROUNDS_PER_GAME, market)
      : buildQueue(genre!, ROUNDS_PER_GAME, market)

    work
      .then((tracks) => {
        if (tracks.length < 5) {
          send({ t: 'queueFailed', reason: 'Spotify only found a handful of songs for that genre. Try another.' })
        } else {
          send({ t: 'setQueue', tracks })
        }
      })
      .catch(() => send({ t: 'queueFailed', reason: 'Could not reach Spotify. Check your connection and try again.' }))
  }, [view?.phase, view?.chosenGenre, view?.round?.index, spotify.user?.country, send])

  const picked = view?.chosenGenre?.id ?? null
  const choose = (option: { id: string; label: string; emoji: string }) => send({ t: 'chooseGenre', option })

  function toggleNominee(id: string) {
    setNominees((current) =>
      current.includes(id) ? current.filter((g) => g !== id) : current.length >= 4 ? current : [...current, id],
    )
  }

  if (!view) {
    return (
      <main className="shell center stack" style={{ minHeight: '100dvh', justifyContent: 'center' }}>
        <p className="eyebrow">{status === 'lost' ? 'Reconnecting…' : 'Opening the room…'}</p>
        <p className="code-shout display">{roomCode}</p>
      </main>
    )
  }

  return (
    <main className="shell stack">
      <div className="flash" data-on={flash} />

      <header className="spread">
        <div className="stack" style={{ gap: '0.2rem' }}>
          <p className="eyebrow">Room</p>
          <p className="display" style={{ fontSize: 'clamp(1.6rem,5vw,2.6rem)', color: 'var(--sun)', letterSpacing: '0.12em' }}>
            {view.code}
          </p>
        </div>
        <div className="row" style={{ gap: '0.5rem' }}>
          <span className={`pill ${status === 'live' ? 'pill--go' : 'pill--hot'}`}>
            {status === 'live' ? 'On air' : status === 'lost' ? 'Reconnecting' : 'Connecting'}
          </span>
          {(view.phase === 'round' || view.phase === 'reveal') && (
            <>
              {view.chosenGenre && (
                <span className="pill">
                  {view.chosenGenre.emoji} {view.chosenGenre.label}
                </span>
              )}
              <span className="pill pill--gold">
                Round {(round?.index ?? 0) + 1}/{view.totalRounds}
              </span>
            </>
          )}
          {view.phase !== 'lobby' && view.phase !== 'finished' && (
            <button
              type="button"
              className="btn btn--ghost"
              style={{ padding: '0.3rem 0.8rem', fontSize: '0.7rem' }}
              onClick={() => setStopping((open) => !open)}
            >
              {stopping ? 'Close' : 'Stop'}
            </button>
          )}
        </div>
      </header>

      <SpotifyGate spotify={spotify} />

      {/*
        Stopping mid-party is destructive and easy to hit by accident, so it
        lives away from the game controls and asks what kind of stop you mean.
      */}
      {stopping && (
        <section className="panel stack">
          <p className="eyebrow">Stop the game</p>
          <div className="row">
            <button
              type="button"
              className="btn btn--go"
              onClick={() => { send({ t: 'backToGenre' }); setStopping(false) }}
            >
              Different music
            </button>
            <button
              type="button"
              className="btn btn--gold"
              onClick={() => { send({ t: 'endGame' }); setStopping(false) }}
            >
              Finish and show scores
            </button>
            <button
              type="button"
              className="btn btn--hot"
              onClick={() => { send({ t: 'restart' }); setStopping(false) }}
            >
              Back to the lobby
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setStopping(false)}>
              Keep playing
            </button>
          </div>
          <p className="muted tiny">
            Different music keeps everyone&rsquo;s scores and sends you back to the genres. Back to the
            lobby wipes the scores and starts the night over.
          </p>
        </section>
      )}

      {view.error && <p className="notice">{view.error}</p>}

      {/* ---------------- lobby ---------------- */}
      {view.phase === 'lobby' && (
        <>
          <section className="panel stack">
            <p className="eyebrow">How are you playing?</p>
            <div className="modes">
              {MODES.map((m) => (
                <button key={m} type="button" className="mode" data-on={mode === m} onClick={() => send({ t: 'setMode', mode: m })}>
                  {MODE_COPY[m].name}
                </button>
              ))}
            </div>
            <p className="muted tiny">{copy.blurb}</p>
          </section>

          {copy.needsPhones ? (
            <section className="panel stack center">
              <p className="eyebrow">Everyone goes to this page and puts in</p>
              <p className="code-shout">{view.code}</p>
              <p className="muted tiny">{players.length ? `${players.length} in the room` : 'Nobody’s here yet.'}</p>
            </section>
          ) : (
            <section className="panel stack">
              <p className="eyebrow">Who’s playing?</p>
              <form
                className="row"
                style={{ gap: '0.5rem' }}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!rosterName.trim()) return
                  send({ t: 'addRoster', name: rosterName })
                  setRosterName('')
                }}
              >
                <input
                  className="field grow"
                  value={rosterName}
                  onChange={(e) => setRosterName(e.target.value)}
                  placeholder="Add a name"
                  maxLength={16}
                />
                <button className="btn btn--go" type="submit">Add</button>
              </form>
              <Scoreboard players={players} round={null} hostId={view.hostId} />
            </section>
          )}

          <button
            type="button"
            className="btn btn--hot btn--big btn--wide"
            disabled={players.length === 0}
            onClick={() => send({ t: 'nominateGenres', genreIds: [] })}
          >
            {players.length === 0 ? 'Add someone first' : 'Pick the music'}
          </button>
        </>
      )}

      {/* ---------------- genre ---------------- */}
      {view.phase === 'genre' && (
        <section className="panel stack">
          {mode === 'one-phone' || view.genreOptions.length === 0 ? (
            <>
              <p className="eyebrow">
                {mode === 'one-phone' ? 'Pick a genre' : 'Choose four to put to the room'}
              </p>

              <form
                className="row"
                style={{ gap: '0.5rem' }}
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!query.trim()) return
                  setSearching(true)
                  const found = await searchPlaylists(query, spotify.user?.country ?? 'US').catch(() => [])
                  setHits(found)
                  setSearching(false)
                }}
              >
                <input
                  className="field grow"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Or search Spotify — “90s Bollywood”, “yacht rock”…"
                />
                <button type="submit" className="btn btn--ghost" disabled={searching || !query.trim()}>
                  {searching ? 'Looking…' : 'Search'}
                </button>
                {hits && (
                  <button type="button" className="btn btn--ghost" onClick={() => { setHits(null); setQuery('') }}>
                    Clear
                  </button>
                )}
              </form>

              {hits && (
                hits.length === 0 ? (
                  <p className="muted tiny">Nothing came back for that. Try different words.</p>
                ) : (
                  <div className="choices">
                    {hits.map((h) => (
                      <GenreCard
                        key={h.id}
                        emoji="🎧"
                        label={h.name}
                        note={`${h.owner}${h.tracks ? ` · ${h.tracks} songs` : ''}`}
                        picked={picked === `playlist:${h.id}`}
                        onPick={() => choose({ id: `playlist:${h.id}`, label: h.name, emoji: '🎧' })}
                        onGo={() => send({ t: 'start' })}
                      />
                    ))}
                  </div>
                )
              )}

              {!hits && (
                <div className="choices">
                  {GENRES.map((g) => (
                    <GenreCard
                      key={g.id}
                      emoji={g.emoji}
                      label={g.label}
                      picked={mode === 'one-phone' ? picked === g.id : nominees.includes(g.id)}
                      // Nominating four is a multi-select, so no go-arrow there.
                      onPick={() =>
                        mode === 'one-phone'
                          ? choose({ id: g.id, label: g.label, emoji: g.emoji })
                          : toggleNominee(g.id)
                      }
                      onGo={mode === 'one-phone' ? () => send({ t: 'start' }) : undefined}
                    />
                  ))}
                </div>
              )}
              {mode !== 'one-phone' && (
                <button
                  type="button"
                  className="btn btn--hot btn--wide"
                  disabled={nominees.length !== 4}
                  onClick={() => send({ t: 'nominateGenres', genreIds: nominees })}
                >
                  {nominees.length === 4 ? 'Put it to the room' : `Pick ${4 - nominees.length} more`}
                </button>
              )}
            </>
          ) : (
            <>
              <p className="eyebrow">
                {view.voteClosed ? 'The room has spoken' : `Voting · ${view.votesIn} of ${players.length} in`}
              </p>
              <div className="choices">
                {view.genreOptions.map((g) => {
                  const tally = view.voteCounts[g.id] ?? 0
                  const leader = Math.max(0, ...Object.values(view.voteCounts))
                  return (
                    <GenreCard
                      key={g.id}
                      emoji={g.emoji}
                      label={g.label}
                      note={`${tally} vote${tally === 1 ? '' : 's'}`}
                      won={view.voteClosed && tally === leader && tally > 0}
                      picked={picked === g.id}
                      onPick={() => choose(g)}
                      onGo={() => send({ t: 'start' })}
                    />
                  )
                })}
              </div>
              <p className="muted tiny">Tap any genre to settle it yourself — the host’s veto beats the tally.</p>
              {!view.voteClosed && (
                <button type="button" className="btn btn--ghost btn--wide" onClick={() => send({ t: 'closeVote' })}>
                  Close the vote
                </button>
              )}
            </>
          )}

          {view.chosenGenre && (
            <button type="button" className="btn btn--go btn--big btn--wide" onClick={() => send({ t: 'start' })}>
              Play {view.chosenGenre.emoji} {view.chosenGenre.label}
            </button>
          )}
        </section>
      )}

      {/* ---------------- loading ---------------- */}
      {view.phase === 'loading' && (
        <section className="panel center stack">
          <p className="eyebrow">Queueing up</p>
          <p className="display" style={{ fontSize: '1.6rem' }}>
            {view.chosenGenre?.emoji} {view.chosenGenre?.label}
          </p>
          <p className="muted tiny">Twenty songs, thirty seconds each.</p>
        </section>
      )}

      {/* ---------------- round ---------------- */}
      {view.phase === 'round' && round && (
        <section className="stack">
          <div className="panel row" style={{ justifyContent: 'center', gap: '2rem' }}>
            <RecordClock clip={round.clip} elapsed={elapsed} round={round.index} totalRounds={view.totalRounds} size={300} />

            <div className="stack grow" style={{ minWidth: '260px' }}>
              <div className="stack" style={{ gap: '0.4rem' }}>
                <p className="eyebrow">Worth right now</p>
                <p className="display" style={{ fontSize: '2.4rem', color: 'var(--sun)' }}>{pointsAtStage(round.stage)}</p>
                <Ladder stage={round.stage} onJump={(stage) => send({ t: 'setStage', stage })} />
              </div>

              <div className="row">
                <button
                  type="button"
                  className="btn btn--go btn--big"
                  onClick={() => send({ t: canPlay ? 'play' : 'pause' })}
                  disabled={round.clip.status === 'ended'}
                >
                  {canPlay ? '▶ Play' : '❚❚ Pause'}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => send({ t: 'replay' })}
                  title="Play the same clue again, same points"
                >
                  ↻ Again
                </button>
                <button
                  type="button"
                  className="btn btn--gold"
                  onClick={() => send({ t: 'extend' })}
                  disabled={isLastRung(round.stage)}
                >
                  {isLastRung(round.stage) ? 'No more clue' : `Give them ${LADDER[round.stage + 1].ms / 1000}s`}
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => send({ t: 'reveal' })}>
                  Nobody got it
                </button>
              </div>

              {/*
                Hosts play too, so the answer stays covered until they ask for
                it. Peeking only spoils a round they had already lost: if they
                recognised the song they can judge without looking, and if they
                didn't, they weren't scoring it anyway.
              */}
              {view.track &&
                (peeked ? (
                  <p className="muted tiny">
                    <span className="pill pill--gold" style={{ marginRight: '0.5rem' }}>Peeked</span>
                    <strong style={{ color: 'var(--bone)' }}>{view.track.name}</strong> — {view.track.artist}
                  </p>
                ) : (
                  <div className="row" style={{ gap: '0.6rem' }}>
                    <p className="muted tiny" style={{ margin: 0 }}>Answer hidden so you can play too.</p>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      style={{ padding: '0.3rem 0.8rem', fontSize: '0.72rem' }}
                      onClick={() => setPeeked(true)}
                    >
                      Peek
                    </button>
                  </div>
                ))}
            </div>
          </div>

          {mode !== 'one-phone' && (
            <div className="panel stack">
              <p className="eyebrow">{pending.length ? 'Buzzed in' : 'Waiting for a buzz'}</p>
              {pending.length === 0 ? (
                <p className="muted tiny">Nobody’s in yet.</p>
              ) : (
                pending.map((buzz) => (
                  <div key={`${buzz.playerId}-${buzz.at}`} className="spread slam">
                    <span className="row" style={{ gap: '0.5rem' }}>
                      <strong className="display" style={{ fontSize: '1.2rem' }}>{byId.get(buzz.playerId)?.name ?? 'Someone'}</strong>
                      <span className="mono tiny" style={{ color: 'var(--dim)' }}>at {(buzz.atMs / 1000).toFixed(1)}s</span>
                    </span>
                    <span className="row" style={{ gap: '0.4rem' }}>
                      <button type="button" className="btn btn--go" onClick={() => send({ t: 'judge', playerId: buzz.playerId, correct: true })}>
                        Right · +{pointsAtStage(round.stage)}
                      </button>
                      <button type="button" className="btn btn--hot" onClick={() => send({ t: 'judge', playerId: buzz.playerId, correct: false })}>
                        Wrong · −5
                      </button>
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          <div className="panel stack">
            <p className="eyebrow">Scores</p>
            <Scoreboard
              players={players}
              round={round}
              hostId={view.hostId}
              onAward={mode === 'one-phone' ? (id) => send({ t: 'award', playerId: id }) : undefined}
              onDock={mode === 'one-phone' ? (id) => send({ t: 'dock', playerId: id }) : undefined}
            />
          </div>
        </section>
      )}

      {/* ---------------- reveal ---------------- */}
      {view.phase === 'reveal' && view.revealed && (
        <section className="stack">
          <div className="panel">
            <Reveal
              track={view.revealed}
              winner={round?.winnerId ? byId.get(round.winnerId) : null}
              awarded={round?.awarded ?? null}
            />
          </div>
          <button type="button" className="btn btn--hot btn--big btn--wide" onClick={() => send({ t: 'next' })}>
            Next song
          </button>
          <div className="panel stack">
            <p className="eyebrow">Scores</p>
            <Scoreboard players={players} round={null} hostId={view.hostId} />
          </div>
        </section>
      )}

      {/* ---------------- finished ---------------- */}
      {view.phase === 'finished' && (
        <section className="panel stack center">
          <p className="eyebrow">That’s the lot</p>
          <h2 className="display" style={{ fontSize: 'clamp(2rem,7vw,3.4rem)', color: 'var(--sun)' }}>
            {[...players].sort((a, b) => b.score - a.score)[0]?.name ?? 'Nobody'} wins
          </h2>
          <Scoreboard players={players} round={null} hostId={view.hostId} />
          <div className="row" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn--go btn--big" onClick={() => send({ t: 'backToGenre' })}>
              Another round, same scores
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => send({ t: 'restart' })}>
              Start over
            </button>
          </div>
        </section>
      )}
    </main>
  )
}
