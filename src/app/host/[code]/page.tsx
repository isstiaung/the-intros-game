'use client'

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GENRE_BY_ID } from '@/game/genres'
import { LADDER, MAX_PLAYERS, MODES, MODE_COPY, NAME_MAX, cleanName, isLastRung, pointsAtStage, sameName, winnerHeadline, type Mode } from '@/game/rules'
import { GenreCard } from '@/components/GenreCard'
import { Ladder } from '@/components/Ladder'
import { Record as RecordClock } from '@/components/Record'
import { Reveal } from '@/components/Reveal'
import type { GenreOption, Track } from '@/game/types'
import { Scoreboard } from '@/components/Scoreboard'
import { Confetti } from '@/components/Confetti'
import { useAnnouncer } from '@/components/Announcer'
import { playbackIssue, useSpotify, useSpotifyPlayback, type PlaybackIssue } from '@/lib/useSpotify'
import { AnswerHint } from '@/components/AnswerHint'
import { SpotifyError, artistQueue, buildQueue, decadeQueue, playTrack, tracksFromPlaylist } from '@/lib/spotify'
import { CategoryPicker } from '@/components/CategoryPicker'
import { SpotifyGate } from '@/components/SpotifyGate'
import { readIdentity, useRoom } from '@/lib/useRoom'

/** Coarse browser family for diagnostics — enough to spot autoplay rules, no more. */
function coarseBrowser(): string {
  const ua = navigator.userAgent
  const kind = /Mobi|Android|iPhone|iPad/.test(ua) ? 'mobile' : 'desktop'
  const name = /Edg\//.test(ua)
    ? 'edge'
    : /Firefox\//.test(ua)
      ? 'firefox'
      : /Chrome\//.test(ua)
        ? 'chrome'
        : /Safari\//.test(ua)
          ? 'safari'
          : 'other'
  return `${name}/${kind}`
}

/** What to tell a host whose clip went silent, by cause. */
function problemCopy(p: PlaybackIssue): { title: string; hint: string } {
  switch (p.kind) {
    case 'play-rejected':
      if (p.status === 404) return { title: 'Spotify lost this device', hint: 'Reconnecting now — try again in a moment.' }
      if (p.status === 403)
        return { title: 'Spotify won’t play that song', hint: 'It may not be licensed in your country or on this account. Skip it.' }
      if (p.status === 401) return { title: 'Your Spotify session expired', hint: 'Unlink and link Spotify again, then retry.' }
      if (p.status === 0) return { title: 'Couldn’t reach Spotify', hint: 'Check the connection, then try again.' }
      return { title: 'Spotify refused to play that', hint: p.reason ? `Spotify said: ${p.reason}` : `Error ${p.status}.` }
    case 'no-audio':
      return { title: 'No sound came out', hint: 'Spotify took the song but nothing started. A fresh try usually fixes it.' }
    case 'playback-error':
      return { title: 'Spotify couldn’t load that song', hint: p.reason ?? 'Try again, or skip it.' }
    case 'autoplay-blocked':
      return { title: 'The browser blocked the sound', hint: 'Tap Try again — browsers only allow audio straight from a tap.' }
    case 'stop-failed':
      return { title: 'Couldn’t stop the song', hint: 'It may still be playing. Tap Stop it, or pause it in Spotify.' }
    default:
      return { title: 'Spotify dropped this device', hint: 'Reconnecting — this usually takes a second or two.' }
  }
}

/**
 * The take a playback report is about, from the key the playback hook was
 * given (`index:stage:take`), so the room can ignore one that crossed a replay
 * or a new rung on the wire.
 */
function takeOf(key?: string): { index?: number; stage?: number; take?: number } {
  const [index, stage, take] = (key ?? '').split(':').map(Number)
  return Number.isInteger(index) && Number.isInteger(stage) && Number.isInteger(take) ? { index, stage, take } : {}
}

export default function HostPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params)
  const roomCode = code.toUpperCase()

  const [name, setName] = useState('Host')
  /** Whether the name is one they gave, rather than the stand-in, so only theirs is remembered. */
  const [named, setNamed] = useState(false)
  /** Restarted on every buzz: two buzzes close together used to share one flash. */
  const [flash, setFlash] = useState(0)
  const [nominees, setNominees] = useState<GenreOption[]>([])
  const [rosterName, setRosterName] = useState('')
  const [rosterError, setRosterError] = useState<string | null>(null)
  const [listening, setListening] = useState(false)
  const [listenError, setListenError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [wiping, setWiping] = useState(false)
  const { announce, region } = useAnnouncer()

  useEffect(() => {
    const given = readIdentity().name
    setName(given || 'Host')
    setNamed(Boolean(given))
  }, [])

  const onBuzz = useCallback(
    (who: string) => {
      setFlash(Date.now())
      announce(`${who} buzzed in.`)
    },
    [announce],
  )
  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash((f) => (f === flash ? 0 : f)), 450)
    return () => clearTimeout(timer)
  }, [flash])

  const {
    view,
    status,
    error: rawRoomError,
    errorCode,
    send,
    serverNow,
  } = useRoom({
    code: roomCode,
    name,
    asHost: true,
    onBuzz,
    rememberName: named,
  })
  // A host reaching their room from a browser without its key arrives as a
  // stranger with the host's name, and the room turns the name away. Say what
  // actually happened.
  const roomError =
    errorCode === 'name-taken'
      ? 'This room is being hosted from another browser or device. Carry on there, or start a new room from the front page.'
      : rawRoomError
  const round = view?.round ?? null
  /** The phase as it is now, for async work that outlives the render that began it. */
  const phaseRef = useRef(view?.phase)
  phaseRef.current = view?.phase
  /*
   * Taps sent while the socket is down are dropped — a "Got it" during a wifi
   * blip awarded nothing and said nothing. The game controls go dead instead,
   * under a banner, until the room can hear them again.
   */
  const offline = status !== 'live'

  const handleEnded = useCallback((key?: string) => send({ t: 'clipEnded', ...takeOf(key) }), [send])
  const handleStarted = useCallback((key?: string) => send({ t: 'clipStarted', ...takeOf(key) }), [send])

  // The host is the only device that makes a sound, so one Premium account
  // covers the whole room and players never sign into anything.
  const spotify = useSpotify(true)
  const takeKey = `${round?.index ?? -1}:${round?.stage ?? -1}:${round?.take ?? 0}`
  // Spotify is linked but has no device: still coming up, reconnecting, or in
  // trouble. Starting a clip now would run the countdown and open the buzzers
  // on silence, because nothing can play. (Unlinked, the clock still runs.)
  const waitingForDevice = spotify.linked && !spotify.deviceId
  // Unreachable is a blip being retried, not a fault to fix: it reads as waiting.
  const spotifyBroken =
    waitingForDevice && spotify.state !== 'connecting' && spotify.state !== 'idle' && spotify.state !== 'unreachable'
  useSpotifyPlayback({
    deviceId: spotify.deviceId,
    track: view?.track ?? null,
    clip: round?.clip ?? null,
    roundKey: takeKey,
    serverNow,
    onEnded: handleEnded,
    getPlaybackState: spotify.getPlaybackState,
    startedAfter: spotify.startedAfter,
    onStarted: handleStarted,
    onProblem: spotify.raise,
    holdAudio: listening,
    stop: spotify.stop,
  })

  // A new clue is a fresh attempt; an old failure notice would only mislead.
  const { clearProblem } = spotify
  useEffect(() => clearProblem(), [takeKey, clearProblem])

  // Playback happens in this browser, out of the server's sight. Report trouble
  // to the room so it reaches the Worker's logs and can be investigated.
  const reported = spotify.problem
  useEffect(() => {
    if (!reported) return
    send({
      t: 'diag',
      event: reported.kind,
      detail: {
        reason: reported.reason,
        status: reported.status,
        track: reported.trackId,
        device: Boolean(spotify.deviceId),
        player: spotify.state,
        visible: document.visibilityState,
        browser: coarseBrowser(),
      },
    })
    // Once per problem: the other values are context, not triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reported, send])

  // A failed start means nothing is audible. Freeze the clip so the clue isn't
  // spent in silence and the buzzers close — otherwise the room could buzz on a
  // song nobody can hear. Try again starts a fresh take.
  useEffect(() => {
    if (reported && round?.clip.status === 'playing') send({ t: 'pause' })
    // Once per problem, judged against the clip as it stood.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reported, send])

  // A failed Play the song at one reveal must not greet the next one.
  useEffect(() => setListenError(null), [view?.phase, round?.index])

  // Leaving the reveal must silence a song left playing for the room.
  useEffect(() => {
    if (view?.phase === 'reveal' || !listening) return
    void spotify.stop()
    setListening(false)
  }, [view?.phase, listening, spotify.stop])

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
    if (view?.phase !== 'loading' || !view.chosenGenre) {
      // Leaving the loading phase, however it ended, frees the guard. It used
      // to stick for the session: a failed build could never be retried, and
      // "another round, same music" sat on "Queueing up" forever.
      buildingRef.current = null
      return
    }
    const key = `${view.chosenGenre.id}:${Date.now()}`
    if (buildingRef.current?.startsWith(`${view.chosenGenre.id}:`)) return
    buildingRef.current = key

    const market = spotify.user?.country ?? 'US'
    const id = view.chosenGenre.id

    // The id says where the songs come from: a playlist, a decade, one act, or
    // a curated genre's seed artists.
    let work: Promise<Track[]> | null = null
    if (id.startsWith('playlist:')) {
      work = tracksFromPlaylist(id.slice('playlist:'.length), view.roundCount, market)
    } else if (id.startsWith('decade:')) {
      const [from, to] = id.slice('decade:'.length).split('-').map(Number)
      work = decadeQueue(from, to, view.roundCount, market)
    } else if (id.startsWith('artist:')) {
      const rest = id.slice('artist:'.length)
      const split = rest.indexOf(':')
      work = artistQueue(rest.slice(0, split), rest.slice(split + 1), view.roundCount, market)
    } else {
      const genre = GENRE_BY_ID.get(id)
      if (genre) work = buildQueue(genre, view.roundCount, market)
    }
    if (!work) return

    work
      .then((tracks) => {
        // A build the host walked away from must not land on a newer choice.
        if (buildingRef.current !== key) return
        if (tracks.length < 5) {
          send({ t: 'queueFailed', reason: 'Spotify only found a handful of songs for that genre. Try another.' })
        } else {
          send({ t: 'setQueue', tracks })
        }
      })
      .catch((err: unknown) => {
        if (buildingRef.current !== key) return
        send({
          t: 'queueFailed',
          reason:
            err instanceof SpotifyError && err.kind === 'expired'
              ? 'Your Spotify link has ended. Link Spotify again, then pick the music.'
              : 'Could not reach Spotify. Check your connection and try again.',
        })
      })
  }, [view?.phase, view?.chosenGenre, spotify.user?.country, send])

  // Nominations belong to one trip through the genre phase, not the whole night.
  useEffect(() => {
    if (view?.phase === 'lobby') setNominees([])
  }, [view?.phase])

  // A menu or a confirm left open must not outlive the screen it was about: the
  // Stop menu used to sit over the final scores after the last Next song.
  useEffect(() => {
    setStopping(false)
    setWiping(false)
  }, [view?.phase])

  const picked = view?.chosenGenre?.id ?? null
  const choose = (option: { id: string; label: string; emoji: string }) => send({ t: 'chooseGenre', option })

  function toggleNominee(option: GenreOption) {
    setNominees((current) =>
      current.some((g) => g.id === option.id)
        ? current.filter((g) => g.id !== option.id)
        : current.length >= 4
          ? current
          : [...current, option],
    )
  }

  /*
   * How the room plays, switchable at any point without losing scores or
   * players: in the lobby, and beside the scores once the game is going. It
   * used to exist only in the lobby, and the only way back there wiped scores.
   */
  const modeSwitch = (
    <div className="modes" role="group" aria-label="How you’re playing">
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          className="mode"
          data-on={mode === m}
          aria-pressed={mode === m}
          onClick={() => send({ t: 'setMode', mode: m })}
        >
          {MODE_COPY[m].name}
        </button>
      ))}
    </div>
  )

  const guests = players.filter((p) => p.id !== view?.hostId)
  // The host does not vote, and neither do empty roster seats or phones that left.
  const voters = guests.filter((p) => p.claimed && p.connected).length

  if (!view) {
    return (
      <main className="shell center stack" style={{ minHeight: '100dvh', justifyContent: 'center' }}>
        {roomError ? (
          <>
            <p className="notice">{roomError}</p>
            <p className="code-shout display">{roomCode}</p>
            <a className="btn btn--go" href="/">Back to the start</a>
          </>
        ) : (
          <>
            <p className="eyebrow">{status === 'lost' ? 'Reconnecting…' : 'Opening the room…'}</p>
            <p className="code-shout display">{roomCode}</p>
          </>
        )}
      </main>
    )
  }

  const stopFailedNotice = spotify.problem && (
    <div className="notice stack" role="alert" style={{ gap: '0.5rem' }}>
      <strong>{problemCopy(spotify.problem).title}</strong>
      <span className="tiny">{problemCopy(spotify.problem).hint}</span>
      <div className="row" style={{ gap: '0.4rem' }}>
        <button
          type="button"
          className="btn btn--hot"
          style={{ padding: '0.35rem 0.9rem', fontSize: '0.75rem' }}
          onClick={async () => {
            if (await spotify.stop()) spotify.clearProblem()
          }}
        >
          Stop it
        </button>
      </div>
    </div>
  )

  return (
    <main className="shell stack">
      {flash > 0 && <div key={flash} className="flash" data-on="true" />}
      {region}

      <header className="spread">
        <div className="stack" style={{ gap: '0.2rem' }}>
          <p className="eyebrow">Room</p>
          <h1 className="display" style={{ fontSize: 'clamp(1.6rem,5vw,2.6rem)', color: 'var(--sun)', letterSpacing: '0.12em' }}>
            <span className="sr-only">Hosting room </span>{view.code}
          </h1>
        </div>
        <div className="row" style={{ gap: '0.5rem' }}>
          <span className={`pill ${status === 'live' ? 'pill--go' : 'pill--hot'}`}>
            {status === 'live' ? 'On air' : status === 'lost' ? 'Reconnecting' : 'Connecting'}
          </span>
          {(view.phase === 'round' || view.phase === 'reveal') && (
            <>
              {view.chosenGenre && (
                <span className="pill pill--label" title={view.chosenGenre.label}>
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

      {/* A song that wouldn't stop matters on any screen, not just mid-round. */}
      {spotify.problem?.kind === 'stop-failed' && view.phase !== 'round' && stopFailedNotice}

      {offline && (
        <p className="notice" role="alert">
          {status === 'closed'
            ? (roomError ?? 'This room has closed.')
            : 'Reconnecting to the room — taps won’t count until you’re back.'}
        </p>
      )}

      {/* Every game control sits in here, so a dropped socket can't swallow a tap. */}
      <fieldset className="stack bare" disabled={offline}>
      {/*
        Stopping mid-party is destructive and easy to hit by accident, so it
        lives away from the game controls and asks what kind of stop you mean.
      */}
      {stopping && (
        <section className="panel stack enter">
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
      {roomError && status !== 'closed' && <p className="notice">{roomError}</p>}

      {/* ---------------- lobby ---------------- */}
      {view.phase === 'lobby' && (
        <>
          <section className="panel stack enter">
            <p className="eyebrow">How are you playing?</p>
            {modeSwitch}
            <p className="muted tiny">{copy.blurb}</p>
          </section>

          {copy.needsPhones ? (
            <section className="panel stack center">
              <p className="eyebrow">Everyone goes to this page and puts in</p>
              <p className="code-shout">{view.code}</p>
              <p className="muted tiny">{guests.length ? `${guests.length} in the room` : 'Nobody’s here yet.'}</p>
              {/* Who is actually in, and a way to drop a stray or a duplicate. */}
              {guests.length > 0 && (
                <div className="row" style={{ justifyContent: 'center' }}>
                  {guests.map((p) => (
                    // Keyed by seat, so each arrival pops in once as they join.
                    <span key={p.id} className="pill row slam" style={{ gap: '0.4rem', opacity: p.connected ? 1 : 0.55 }}>
                      {p.name}
                      <button
                        type="button"
                        className="btn btn--ghost pill__x"
                        aria-label={`Remove ${p.name}`}
                        onClick={() => send({ t: 'removePlayer', playerId: p.id })}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>
          ) : (
            <section className="panel stack">
              <p className="eyebrow">Who’s playing?</p>
              <form
                className="row"
                style={{ gap: '0.5rem' }}
                onSubmit={(e) => {
                  e.preventDefault()
                  const clean = cleanName(rosterName)
                  if (!clean) return
                  // The room turns a repeated name away without a word; say so here instead.
                  if (players.some((p) => sameName(p.name, clean))) {
                    setRosterError(`${clean} is already on the list.`)
                    return
                  }
                  setRosterError(null)
                  send({ t: 'addRoster', name: rosterName })
                  setRosterName('')
                }}
              >
                <input
                  className="field grow"
                  aria-label="A player’s name"
                  value={rosterName}
                  onChange={(e) => setRosterName(e.target.value)}
                  placeholder={players.length >= MAX_PLAYERS ? `That’s the lot — ${MAX_PLAYERS} is the limit` : 'Add a name'}
                  maxLength={NAME_MAX * 4}
                  disabled={players.length >= MAX_PLAYERS}
                />
                <button className="btn btn--go" type="submit" disabled={players.length >= MAX_PLAYERS}>Add</button>
              </form>
              {rosterError && (
                <p className="muted tiny" role="alert">
                  {rosterError}
                </p>
              )}
              <Scoreboard
                players={players}
                round={null}
                hostId={view.hostId}
                onRemove={(id) => send({ t: 'removePlayer', playerId: id })}
              />
            </section>
          )}

          {/* The host is always on the board, so "nobody yet" means no guests. Starting alone still works — people can join or be added later. */}
          {guests.length === 0 && (
            <p className="muted tiny center">
              {copy.needsPhones
                ? 'Nobody’s joined yet. You can start anyway — phones can join mid-game.'
                : 'Nobody added yet. Add names before you start; there’s no adding them mid-game.'}
            </p>
          )}
          <button
            type="button"
            className="btn btn--hot btn--big btn--wide"
            onClick={() => send({ t: 'nominateGenres', genreIds: [] })}
          >
            Pick the music
          </button>
        </>
      )}

      {/* ---------------- genre ---------------- */}
      {view.phase === 'genre' && (
        <section className="panel stack enter">
          {mode === 'one-phone' || view.genreOptions.length === 0 ? (
            <>
              <CategoryPicker
                market={spotify.user?.country ?? 'US'}
                pickedId={view.chosenGenre?.id ?? null}
                onPick={(option) => choose(option)}
                onStart={() => send({ t: 'start' })}
                nominating={mode !== 'one-phone'}
                nominees={nominees.map((g) => g.id)}
                onToggleNominee={toggleNominee}
                roundCount={view.roundCount}
                onRoundCount={(count) => send({ t: 'setRoundCount', count })}
              />

              {mode !== 'one-phone' && (
                <button
                  type="button"
                  className="btn btn--hot btn--wide"
                  disabled={nominees.length !== 4}
                  onClick={() => send({ t: 'nominateGenres', options: nominees })}
                >
                  {nominees.length === 4 ? 'Put it to the room' : `Pick ${4 - nominees.length} more`}
                </button>
              )}
            </>
          ) : (
            <>
              <p className="eyebrow">
                {view.voteClosed ? 'The room has spoken' : `Voting · ${view.votesIn} of ${voters} in`}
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
        <section className="panel center stack enter" style={{ alignItems: 'center' }}>
          {/* Building the queue takes seconds; a still page there read as a hang. */}
          <div className="record record--mini" data-state="playing" aria-hidden="true">
            <div className="record__disc" />
          </div>
          <p className="eyebrow">Queueing up</p>
          <p className="display" style={{ fontSize: '1.6rem' }}>
            {view.chosenGenre?.emoji} {view.chosenGenre?.label}
          </p>
          <p className="muted tiny">{view.roundCount} songs, up to thirty seconds each.</p>
        </section>
      )}

      {/* ---------------- round ---------------- */}
      {view.phase === 'round' && round && (
        <section key={`round-${round.index}`} className="stack enter">
          <div className="panel row round-panel" style={{ justifyContent: 'center', gap: '2rem' }}>
            <RecordClock clip={round.clip} serverNow={serverNow} round={round.index} totalRounds={view.totalRounds} size={300} />

            {/*
              A fixed basis, not the content's width: with `auto`, a long title
              in the hint decided whether this column fit beside the record, so
              the whole panel rearranged itself song by song.
            */}
            <div className="stack" style={{ flex: '1 1 320px', minWidth: 0 }}>
              <div className="stack" style={{ gap: '0.4rem' }}>
                <p className="eyebrow">Worth right now</p>
                {/* Keyed on the rung: the prize dropping is news, so it lands with a thump. */}
                <p key={round.stage} className="display pop" style={{ fontSize: '2.4rem', color: 'var(--sun)' }}>
                  {pointsAtStage(round.stage)}
                </p>
                <Ladder stage={round.stage} onJump={(stage) => send({ t: 'setStage', stage })} />
              </div>

              <div className="row">
                <button
                  type="button"
                  className="btn btn--go btn--big btn--play"
                  onClick={(e) => {
                    // Play and Pause share this button, so a double-click
                    // that outran the round trip played and then paused at
                    // once. The browser numbers the clicks of a double-click;
                    // only the first counts. A deliberate second tap, however
                    // quick, is a click of its own and still goes through.
                    if (e.detail > 1) return
                    if (canPlay) {
                      // Inside the click, so the browser will allow the sound.
                      spotify.activate()
                      spotify.clearProblem()
                    }
                    send(canPlay ? { t: 'play', awaitSound: Boolean(spotify.deviceId) } : { t: 'pause' })
                  }}
                  disabled={round.clip.status === 'ended' || (Boolean(canPlay) && waitingForDevice)}
                >
                  {round.clip.status === 'ended'
                    ? 'Time’s up'
                    : canPlay && spotifyBroken
                      ? 'Fix Spotify first'
                      : canPlay && waitingForDevice
                        ? 'Waiting for Spotify…'
                        : canPlay
                          ? '▶ Play'
                          : '❚❚ Pause'}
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
                  onClick={() => send({ t: 'extend', from: round.stage })}
                  disabled={isLastRung(round.stage)}
                >
                  {isLastRung(round.stage) ? 'No more clue' : `Give them ${LADDER[round.stage + 1].ms / 1000}s`}
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => send({ t: 'reveal' })}>
                  Nobody got it
                </button>
              </div>

              {spotify.problem?.kind === 'stop-failed' && stopFailedNotice}
              {spotify.problem && spotify.problem.kind !== 'stop-failed' && (
                <div className="notice stack" role="alert" style={{ gap: '0.5rem' }}>
                  <strong>{problemCopy(spotify.problem).title}</strong>
                  <span className="tiny">{problemCopy(spotify.problem).hint}</span>
                  <div className="row" style={{ gap: '0.4rem' }}>
                    <button
                      type="button"
                      className="btn btn--go"
                      style={{ padding: '0.35rem 0.9rem', fontSize: '0.75rem' }}
                      disabled={waitingForDevice}
                      onClick={() => {
                        // A fresh take from the top, started inside this click
                        // so the browser will allow the sound.
                        spotify.activate()
                        spotify.clearProblem()
                        send({ t: 'replay' })
                        send({ t: 'play', awaitSound: true })
                      }}
                    >
                      {waitingForDevice ? 'Waiting for Spotify…' : 'Try again'}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      style={{ padding: '0.35rem 0.9rem', fontSize: '0.75rem' }}
                      onClick={() => {
                        void spotify.stop()
                        spotify.clearProblem()
                        send({ t: 'next', index: round.index })
                      }}
                    >
                      Skip this song
                    </button>
                  </div>
                </div>
              )}

              {/*
                Hosts play too, so the answer stays covered. The hint gives away
                only as much as the host asks for — the title's shape, a letter,
                the artist — so checking a guess need not spend the round.
              */}
              {view.track && <AnswerHint key={round.index} title={view.track.name} artist={view.track.artist} />}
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
            <div className="spread">
              <p className="eyebrow">Scores</p>
              <div className="modes--compact">{modeSwitch}</div>
            </div>
            <Scoreboard
              players={players}
              round={round}
              hostId={view.hostId}
              onAward={mode === 'one-phone' ? (id) => send({ t: 'award', playerId: id }) : undefined}
              onDock={mode === 'one-phone' ? (id) => send({ t: 'dock', playerId: id }) : undefined}
              disabled={offline}
            />
          </div>
        </section>
      )}

      {/* ---------------- reveal ---------------- */}
      {view.phase === 'reveal' && view.revealed && (
        <section key={`reveal-${round?.index ?? 0}`} className="stack enter">
          <div className="panel stack">
            <Reveal
              track={view.revealed}
              winner={round?.winnerId ? byId.get(round.winnerId) : null}
              awarded={round?.awarded ?? null}
            />
            {/* Nobody getting it is no reason not to hear it. */}
            {spotify.deviceId && (
              <div className="row" style={{ gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn--go"
                  onClick={async () => {
                    const device = spotify.deviceId
                    const uri = view?.revealed?.uri
                    if (!device || !uri) return
                    setListenError(null)
                    if (listening) {
                      await spotify.stop()
                      setListening(false)
                      return
                    }
                    // Unlock audio inside the click, and hold the round's own
                    // playback off the device before the request goes out.
                    spotify.activate()
                    setListening(true)
                    const result = await playTrack(device, uri, 0)
                    // The host can move on while the request is out (a slow
                    // or retried one takes seconds). The song must not then
                    // start under the next round.
                    if (result.ok && phaseRef.current !== 'reveal') {
                      void spotify.stop()
                      return
                    }
                    if (!result.ok) {
                      setListening(false)
                      setListenError(
                        problemCopy(playbackIssue('play-rejected', { status: result.status, reason: result.reason })).title,
                      )
                    }
                  }}
                >
                  {listening ? '❚❚ Stop the song' : '▶ Play the song'}
                </button>
                {listenError && <span className="muted tiny">{listenError}</span>}
              </div>
            )}
          </div>
          <button type="button" className="btn btn--hot btn--big btn--wide" onClick={() => send({ t: 'next', index: round?.index })}>
            Next song
          </button>
          <div className="panel stack">
            <div className="spread">
              <p className="eyebrow">Scores</p>
              <div className="modes--compact">{modeSwitch}</div>
            </div>
            <Scoreboard players={players} round={null} hostId={view.hostId} />
          </div>
        </section>
      )}

      {/* ---------------- finished ---------------- */}
      {view.phase === 'finished' && (
        <section className="panel stack center enter" style={{ position: 'relative' }}>
          <Confetti />
          <p className="eyebrow">That’s the lot</p>
          <h2 className="display slam" style={{ fontSize: 'clamp(2rem,7vw,3.4rem)', color: 'var(--sun)' }}>
            {winnerHeadline(players)}
          </h2>
          <Scoreboard players={players} round={null} hostId={view.hostId} />
          {wiping ? (
            // Wiping the night's scores is one tap from the main button, so it
            // asks first, the same as the Stop menu does.
            <div className="stack enter" style={{ alignItems: 'center' }}>
              <p className="muted">Wipe everyone’s scores and start the night over?</p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <button type="button" className="btn btn--hot" onClick={() => send({ t: 'restart' })}>
                  Yes, wipe them
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => setWiping(false)}>
                  Keep the scores
                </button>
              </div>
            </div>
          ) : (
            <div className="row" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn btn--go btn--big" onClick={() => send({ t: 'backToGenre' })}>
                Another round, same scores
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setWiping(true)}>
                Start over
              </button>
            </div>
          )}
        </section>
      )}
      </fieldset>
    </main>
  )
}
