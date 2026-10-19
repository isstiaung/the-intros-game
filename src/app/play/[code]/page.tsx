'use client'

import { use, useCallback, useEffect, useRef, useState } from 'react'
import { NAME_MAX, cleanName, pointsAtStage, winnerHeadline, winners } from '@/game/rules'
import { Record as RecordClock, TimeLeft } from '@/components/Record'
import { Reveal } from '@/components/Reveal'
import { ScoreChip, Scoreboard, useScoreChanges } from '@/components/Scoreboard'
import { Confetti } from '@/components/Confetti'
import { useAnnouncer } from '@/components/Announcer'
import { readIdentity, useRoom, writeIdentity } from '@/lib/useRoom'

/** Android vibrates; iOS has no Vibration API at all, and the flash carries the moment there. */
function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    /* blocked without a recent tap, or unsupported */
  }
}

type BuzzerState = 'offline' | 'mine' | 'sending' | 'other' | 'armed' | 'ended' | 'waiting'

export default function PlayPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params)
  const roomCode = code.toUpperCase()

  const [name, setName] = useState('')
  const [joined, setJoined] = useState(false)
  const [taken, setTaken] = useState<string | null>(null)
  /** Restarted on every buzz, coloured by whose it was. */
  const [flash, setFlash] = useState<{ n: number; mine: boolean } | null>(null)
  /** Pressed, and the room hasn't answered yet. */
  const [sending, setSending] = useState(false)
  const [shake, setShake] = useState(0)
  const [takeover, setTakeover] = useState<number | null>(null)
  const { announce, region } = useAnnouncer()

  useEffect(() => {
    const identity = readIdentity()
    setName(identity.name)
    // Skip the name prompt for anyone who already gave one on the way in.
    if (identity.name) setJoined(true)
  }, [])

  const meRef = useRef<string | null>(null)
  const onBuzz = useCallback(
    (who: string, playerId: string) => {
      const mine = playerId === meRef.current
      setFlash({ n: Date.now(), mine })
      // Only the phone that got in shakes. Every phone buzzing on every buzz
      // told nobody anything, and taught them to ignore it.
      if (mine) vibrate([40, 30, 90])
      announce(mine ? 'You’re in. Say it out loud.' : `${who} buzzed in.`)
    },
    [announce],
  )

  const { view, status, error, errorCode, send, serverNow } = useRoom({
    code: roomCode,
    name,
    asHost: false,
    onBuzz,
    enabled: joined,
  })
  meRef.current = view?.you.id ?? null

  // Someone here already has that name: ask for another rather than strand them.
  useEffect(() => {
    if (status !== 'closed' || errorCode !== 'name-taken') return
    setTaken(error)
    setJoined(false)
  }, [status, errorCode, error])

  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash((f) => (f?.n === flash.n ? null : f)), 450)
    return () => clearTimeout(timer)
  }, [flash])

  const round = view?.round ?? null
  const mode = view?.mode ?? 'one-phone'
  const youId = view?.you.id ?? ''

  const me = view?.players.find((p) => p.id === youId) ?? null
  const changes = useScoreChanges(view?.players ?? [])
  const unclaimed = view?.players.filter((p) => !p.claimed) ?? []
  // One claim per phone, and only from a seat with nothing riding on it.
  // Claiming a second name used to delete the first and merge the points.
  const canClaim = Boolean(me && !me.roster && me.score === 0 && youId !== view?.hostId && unclaimed.length > 0)
  const alreadyIn = round?.buzzes.some((b) => b.playerId === youId && b.verdict === 'pending') ?? false
  const myMisses = round?.misses?.[youId] ?? 0
  // Playing and audible: the host's device has reported the first note.
  const sounding = round?.clip.status === 'playing' && !round.clip.starting
  // A buzz sent while the socket is down is silently dropped, so the button
  // must not look armed then.
  const canBuzz = status === 'live' && view?.phase === 'round' && sounding && !alreadyIn && !round?.winnerId
  const someoneElseIn = round?.buzzes.find((b) => b.verdict === 'pending' && b.playerId !== youId) ?? null
  const someoneElse = someoneElseIn ? (view?.players.find((p) => p.id === someoneElseIn.playerId)?.name ?? 'Someone') : null
  // The host does not vote, and neither do empty roster seats or phones that left.
  const voters = view ? view.players.filter((p) => p.claimed && p.connected && p.id !== view.hostId).length : 0

  // The optimistic press gives way to the room's answer, or to nothing at all.
  const buzzCount = round?.buzzes.length ?? 0
  useEffect(() => setSending(false), [buzzCount, round?.index, round?.clip.status])
  useEffect(() => {
    if (!sending) return
    const timer = setTimeout(() => setSending(false), 1500)
    return () => clearTimeout(timer)
  }, [sending])

  // A wrong verdict for this phone: a shake, a long buzz, and the price.
  const missesSeen = useRef<{ round: number; misses: number }>({ round: -1, misses: 0 })
  useEffect(() => {
    if (!round) return
    const seen = missesSeen.current
    if (seen.round === round.index && myMisses > seen.misses) {
      setShake(Date.now())
      vibrate(220)
      announce('Wrong. Minus five. You can go again.')
    }
    missesSeen.current = { round: round.index, misses: myMisses }
  }, [round, myMisses, announce])

  // Getting it right deserves more than a pill at the bottom of the card.
  const celebrated = useRef<number | null>(null)
  useEffect(() => {
    if (view?.phase !== 'reveal' || !round || round.winnerId !== youId || celebrated.current === round.index) return
    celebrated.current = round.index
    setTakeover(round.awarded ?? 0)
    vibrate([60, 40, 60, 40, 160])
  }, [view?.phase, round, youId])
  // Its own effect: the one above re-runs on every broadcast, which would cancel the timer.
  useEffect(() => {
    if (takeover === null) return
    const timer = setTimeout(() => setTakeover(null), 2600)
    return () => clearTimeout(timer)
  }, [takeover])

  const revealedName = view?.phase === 'reveal' ? view.revealed?.name : undefined
  const revealedArtist = view?.revealed?.artist
  useEffect(() => {
    if (revealedName) announce(`It was ${revealedName} by ${revealedArtist}.`)
  }, [revealedName, revealedArtist, announce])

  const lastPress = useRef(0)
  const buzz = () => {
    if (!canBuzz) return
    // Pointer-down and click both land here; one press is one buzz.
    if (Date.now() - lastPress.current < 600) return
    lastPress.current = Date.now()
    setSending(true)
    vibrate(25)
    send({ t: 'buzz' })
  }

  /* ---------------- name gate ---------------- */
  if (!joined) {
    return (
      <main className="shell stack" style={{ minHeight: '100dvh', justifyContent: 'center', maxWidth: '440px' }}>
        <header className="stack center">
          <h1 className="sr-only">Join room {roomCode}</h1>
          <p className="eyebrow">Joining room</p>
          <p className="code-shout">{roomCode}</p>
        </header>
        <form
          className="panel stack enter"
          onSubmit={(e) => {
            e.preventDefault()
            const clean = cleanName(name)
            if (!clean) return
            writeIdentity({ playerId: readIdentity().playerId, name: clean })
            setName(clean)
            setTaken(null)
            setJoined(true)
          }}
        >
          {taken && (
            <p className="notice" role="alert">
              {taken}
            </p>
          )}
          <label className="stack" style={{ gap: '0.4rem' }}>
            <span className="eyebrow">What should we call you?</span>
            <input
              className="field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              // Generous: the browser counts UTF-16 units, and cleanName is the real cap.
              maxLength={NAME_MAX * 4}
              autoFocus
            />
          </label>
          <button type="submit" className="btn btn--hot btn--big btn--wide" disabled={!cleanName(name)}>
            I’m in
          </button>
        </form>
      </main>
    )
  }

  // The room told this phone not to come back. Say why, and stop pretending to reconnect.
  if (status === 'closed') {
    return (
      <main className="shell center stack" style={{ minHeight: '100dvh', justifyContent: 'center', maxWidth: '440px' }}>
        <p className="notice">{error ?? 'You’re no longer in this room.'}</p>
        <p className="code-shout">{roomCode}</p>
        <a className="btn btn--go" href="/">Back to the start</a>
      </main>
    )
  }

  if (!view) {
    return (
      <main className="shell center stack" style={{ minHeight: '100dvh', justifyContent: 'center' }}>
        {error ? (
          <>
            <p className="notice">{error}</p>
            <p className="code-shout">{roomCode}</p>
            <a className="btn btn--go" href="/">Back to the start</a>
          </>
        ) : (
          <>
            <p className="eyebrow">{status === 'lost' ? 'Reconnecting…' : 'Finding the room…'}</p>
            <p className="code-shout">{roomCode}</p>
          </>
        )}
      </main>
    )
  }

  const buzzerState: BuzzerState | null = !round
    ? null
    : status !== 'live'
      ? 'offline'
      : alreadyIn
        ? 'mine'
        : sending
          ? 'sending'
          : someoneElse
            ? 'other'
            : sounding
              ? 'armed'
              : round.clip.status === 'ended'
                ? 'ended'
                : 'waiting'

  const buzzerLabel: Record<BuzzerState, string> = {
    offline: 'Reconnecting…',
    mine: 'In!',
    sending: 'In?',
    other: `${someoneElse} is in`,
    armed: 'Buzz',
    ended: 'Time’s up',
    waiting: 'Wait…',
  }
  const buzzerHelp: Record<BuzzerState, string> = {
    offline: 'Getting back into the room.',
    mine: 'Say it out loud.',
    sending: 'Telling the room…',
    other: `${someoneElse} buzzed first. The host is judging.`,
    armed: myMisses ? 'Wrong so far — every miss is −5. Go again if you know it.' : 'Hit it the moment you know.',
    ended: 'The clip ran out. The host decides what’s next.',
    waiting:
      round?.clip.status === 'paused'
        ? myMisses
          ? 'Wrong — that’s −5. You can buzz again when it restarts.'
          : 'Paused. The host will start it again.'
        : round?.clip.starting
          ? 'Here it comes…'
          : 'Buzzer goes live when the clip plays.',
  }

  const claimPanel = canClaim && (
    <section className="panel stack enter">
      <p className="eyebrow">Already on the host’s list?</p>
      <p className="muted tiny">Tap your name to take over its score. You can only do this once.</p>
      <div className="row">
        {unclaimed.map((p) => (
          <button key={p.id} type="button" className="btn btn--ghost" onClick={() => send({ t: 'claim', playerId: p.id })}>
            I’m {p.name}
          </button>
        ))}
      </div>
    </section>
  )
  // Up top while nothing is happening; under the buzzer once it is, so a claim
  // collapsing the panel can't move the buzzer out from under a thumb.
  const settling = view.phase === 'lobby' || view.phase === 'genre' || view.phase === 'loading'

  const leader = Math.max(0, ...Object.values(view.voteCounts))
  const chosenId = view.chosenGenre?.id ?? null
  const vetoed = view.voteClosed && chosenId !== null && (view.voteCounts[chosenId] ?? 0) < leader

  return (
    <main className="shell stack" style={{ maxWidth: '520px', minHeight: '100dvh' }}>
      {flash && <div key={flash.n} className="flash" data-on="true" data-mine={flash.mine} />}
      {region}
      <h1 className="sr-only">Room {view.code}</h1>

      {takeover !== null && (
        <button type="button" className="takeover" onClick={() => setTakeover(null)}>
          <span className="takeover__title">You got it</span>
          <span className="takeover__points">+{takeover}</span>
        </button>
      )}

      {error && (
        <p className="notice">
          {error} <a href="/" style={{ color: 'inherit' }}>Back to the start</a>
        </p>
      )}

      <header className="spread">
        <div className="row" style={{ gap: '0.5rem' }}>
          <span className="pill pill--gold">{view.code}</span>
          <span className={`pill ${status === 'live' ? 'pill--go' : 'pill--hot'}`}>
            {status === 'live' ? 'In' : 'Reconnecting'}
          </span>
          {/* What you're actually playing — easy to forget mid-round. */}
          {view.chosenGenre && (view.phase === 'round' || view.phase === 'reveal') && (
            <span className="pill pill--label" title={view.chosenGenre.label}>
              {view.chosenGenre.emoji} {view.chosenGenre.label}
            </span>
          )}
        </div>
        {me && (
          <span className="row" style={{ gap: '0.5rem' }}>
            <strong>{me.name}</strong>
            <span className="display score-pop" style={{ fontSize: '1.4rem', color: 'var(--sun)' }}>
              {me.score}
              <ScoreChip change={changes.get(me.id)} />
            </span>
          </span>
        )}
      </header>

      {settling && claimPanel}

      {/* ---------------- waiting ---------------- */}
      {(view.phase === 'lobby' || view.phase === 'loading') && (
        <section key={view.phase} className="panel stack center enter" style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          {view.phase === 'loading' && <div className="record record--mini" data-state="playing" aria-hidden="true"><div className="record__disc" /></div>}
          <p className="eyebrow">{view.phase === 'loading' ? 'Queueing up' : 'You’re in'}</p>
          <p className="display" style={{ fontSize: '1.6rem' }}>
            {view.phase === 'loading' ? `${view.chosenGenre?.emoji ?? ''} ${view.chosenGenre?.label ?? ''}` : 'Waiting for the host'}
          </p>
          <p className="muted tiny">{view.players.length} in the room</p>
        </section>
      )}

      {/* ---------------- voting ---------------- */}
      {view.phase === 'genre' && (
        <section className="panel stack enter">
          {mode === 'one-phone' ? (
            <p className="muted center">The host is picking. Look up.</p>
          ) : view.genreOptions.length === 0 ? (
            <p className="muted center">The host is choosing what to put to the room.</p>
          ) : (
            <>
              <p className="eyebrow">
                {!view.voteClosed ? 'Pick one' : vetoed ? 'The host overruled the room' : 'The room has spoken'}
              </p>
              <div className="choices">
                {view.genreOptions.map((g) => {
                  const tally = view.voteCounts[g.id] ?? 0
                  const won = view.voteClosed && chosenId === g.id
                  return (
                    <div
                      key={g.id}
                      className={`choice${won ? ' slam' : ''}`}
                      data-picked={view.yourVote === g.id}
                      data-won={won}
                      data-closed={view.voteClosed}
                    >
                      <button
                        type="button"
                        className="choice__face"
                        disabled={view.voteClosed || status !== 'live'}
                        aria-pressed={view.yourVote === g.id}
                        title={g.label}
                        onClick={() => send({ t: 'vote', genreId: g.id })}
                      >
                        <span className="choice__emoji">{g.emoji}</span>
                        <span className="choice__label">{g.label}</span>
                        {/* Tallies stay hidden until the vote closes; the server only sends them then. */}
                        {view.voteClosed && (
                          <span className="choice__tally">
                            {tally} vote{tally === 1 ? '' : 's'}
                            {won && vetoed ? ' · host’s pick' : ''}
                          </span>
                        )}
                      </button>
                    </div>
                  )
                })}
              </div>
              {!view.voteClosed && <p className="muted tiny center">{view.votesIn} of {voters} voted</p>}
            </>
          )}
        </section>
      )}

      {/* ---------------- the buzzer ---------------- */}
      {view.phase === 'round' && round && buzzerState && (
        <section key={`round-${round.index}`} className="stack center enter" style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          {mode === 'one-phone' ? (
            <>
              <RecordClock clip={round.clip} serverNow={serverNow} round={round.index} totalRounds={view.totalRounds} size={230} />
              <p className="muted center">Shout it out — the host keeps score.</p>
            </>
          ) : (
            <>
              <div className="row center" style={{ justifyContent: 'center', gap: '0.5rem' }}>
                {/* Keyed on the rung, so a longer clue lands with a thump rather than a silent edit. */}
                <span key={round.stage} className="pill pill--gold pop">Worth {pointsAtStage(round.stage)}</span>
                <span className="pill tabular">
                  <TimeLeft clip={round.clip} serverNow={serverNow} />
                </span>
              </div>

              <button
                key={shake}
                type="button"
                className={`buzzer${canBuzz ? ' buzzer--armed' : ''}${shake ? ' shake' : ''}`}
                data-state={buzzerState}
                data-long={buzzerLabel[buzzerState].length > 12 || undefined}
                disabled={!canBuzz}
                // On press, not release: in a race for the buzzer a click
                // gives away the length of a tap. Keyboards still get a click.
                onPointerDown={(e) => {
                  if (e.pointerType !== 'mouse' || e.button === 0) buzz()
                }}
                onClick={(e) => {
                  if (e.detail === 0) buzz()
                }}
              >
                <span key={buzzerState} className={buzzerState === 'mine' ? 'slam' : undefined}>
                  {buzzerLabel[buzzerState]}
                </span>
              </button>

              <p className="muted tiny center">{buzzerHelp[buzzerState]}</p>
            </>
          )}
        </section>
      )}

      {/* ---------------- reveal ---------------- */}
      {view.phase === 'reveal' && view.revealed && (
        <section key={`reveal-${round?.index ?? 0}`} className="panel enter">
          <Reveal
            track={view.revealed}
            winner={round?.winnerId ? view.players.find((p) => p.id === round.winnerId) : null}
            awarded={round?.awarded ?? null}
          />
        </section>
      )}

      {/* ---------------- finished ---------------- */}
      {view.phase === 'finished' && (
        <section className="panel stack center enter" style={{ position: 'relative' }}>
          <Confetti />
          <p className="eyebrow">That’s the lot</p>
          <h2 className="display slam" style={{ fontSize: '2rem', color: 'var(--sun)' }}>
            {winners(view.players).some((p) => p.id === youId) ? 'You win!' : winnerHeadline(view.players)}
          </h2>
          <Scoreboard players={view.players} round={null} hostId={view.hostId} />
        </section>
      )}

      {!settling && claimPanel}

      {view.phase !== 'finished' && view.phase !== 'round' && (
        <section className="panel stack">
          <p className="eyebrow">Scores</p>
          <Scoreboard players={view.players} round={round} hostId={view.hostId} />
        </section>
      )}
    </main>
  )
}
