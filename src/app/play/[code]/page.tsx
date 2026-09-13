'use client'

import { use, useCallback, useEffect, useState } from 'react'
import { NAME_MAX, cleanName, pointsAtStage, winnerHeadline } from '@/game/rules'
import { Record as RecordClock } from '@/components/Record'
import { Reveal } from '@/components/Reveal'
import { Scoreboard } from '@/components/Scoreboard'
import { useClipClock } from '@/lib/useClip'
import { readIdentity, useRoom, writeIdentity } from '@/lib/useRoom'

export default function PlayPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params)
  const roomCode = code.toUpperCase()

  const [name, setName] = useState('')
  const [joined, setJoined] = useState(false)
  const [flash, setFlash] = useState(false)

  useEffect(() => {
    const identity = readIdentity()
    setName(identity.name)
    // Skip the name prompt for anyone who already gave one on the way in.
    if (identity.name) setJoined(true)
  }, [])

  const onBuzz = useCallback(() => {
    setFlash(true)
    if ('vibrate' in navigator) navigator.vibrate?.(60)
    setTimeout(() => setFlash(false), 450)
  }, [])

  const { view, status, error, send, serverNow } = useRoom({
    code: roomCode,
    name,
    asHost: false,
    onBuzz,
    enabled: joined,
  })

  const round = view?.round ?? null
  const mode = view?.mode ?? 'one-phone'
  const elapsed = useClipClock(round?.clip ?? null, serverNow)

  const me = view?.players.find((p) => p.id === view.you.id) ?? null
  const unclaimed = view?.players.filter((p) => !p.claimed) ?? []
  const lockedOut = round?.lockedOut.includes(view?.you.id ?? '') ?? false
  const alreadyIn = round?.buzzes.some((b) => b.playerId === view?.you.id && b.verdict === 'pending') ?? false
  // A buzz sent while the socket is down is silently dropped, so the button
  // must not look armed then.
  const canBuzz =
    status === 'live' &&
    view?.phase === 'round' &&
    round?.clip.status === 'playing' &&
    !lockedOut &&
    !alreadyIn &&
    !round?.winnerId
  const someoneElseIn = round?.buzzes.find((b) => b.verdict === 'pending' && b.playerId !== view?.you.id) ?? null
  const someoneElse = someoneElseIn ? (view?.players.find((p) => p.id === someoneElseIn.playerId)?.name ?? 'Someone') : null
  // The host does not vote, and neither do empty roster seats or phones that left.
  const voters = view ? view.players.filter((p) => p.claimed && p.connected && p.id !== view.hostId).length : 0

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
          className="panel stack"
          onSubmit={(e) => {
            e.preventDefault()
            const clean = cleanName(name)
            if (!clean) return
            writeIdentity({ playerId: readIdentity().playerId, name: clean })
            setName(clean)
            setJoined(true)
          }}
        >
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

  return (
    <main className="shell stack" style={{ maxWidth: '520px', minHeight: '100dvh' }}>
      <div className="flash" data-on={flash} />
      <h1 className="sr-only">Room {view.code}</h1>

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
            <span className="pill">
              {view.chosenGenre.emoji} {view.chosenGenre.label}
            </span>
          )}
        </div>
        {me && (
          <span className="row" style={{ gap: '0.5rem' }}>
            <strong>{me.name}</strong>
            <span className="display" style={{ fontSize: '1.4rem', color: 'var(--sun)' }}>{me.score}</span>
          </span>
        )}
      </header>

      {unclaimed.length > 0 && me && (
        <section className="panel stack">
          <p className="eyebrow">Already on the host’s list?</p>
          <div className="row">
            {unclaimed.map((p) => (
              <button key={p.id} type="button" className="btn btn--ghost" onClick={() => send({ t: 'claim', playerId: p.id })}>
                I’m {p.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ---------------- waiting ---------------- */}
      {(view.phase === 'lobby' || view.phase === 'loading') && (
        <section className="panel stack center" style={{ flex: 1, justifyContent: 'center' }}>
          <p className="eyebrow">{view.phase === 'loading' ? 'Queueing up' : 'You’re in'}</p>
          <p className="display" style={{ fontSize: '1.6rem' }}>
            {view.phase === 'loading' ? `${view.chosenGenre?.emoji ?? ''} ${view.chosenGenre?.label ?? ''}` : 'Waiting for the host'}
          </p>
          <p className="muted tiny">{view.players.length} in the room</p>
        </section>
      )}

      {/* ---------------- voting ---------------- */}
      {view.phase === 'genre' && (
        <section className="panel stack">
          {mode === 'one-phone' ? (
            <p className="muted center">The host is picking. Look up.</p>
          ) : view.genreOptions.length === 0 ? (
            <p className="muted center">The host is choosing what to put to the room.</p>
          ) : (
            <>
              <p className="eyebrow">{view.voteClosed ? 'Vote closed' : 'Pick one'}</p>
              <div className="choices">
                {view.genreOptions.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="choice"
                    data-picked={view.yourVote === g.id}
                    disabled={view.voteClosed}
                    onClick={() => send({ t: 'vote', genreId: g.id })}
                  >
                    <span className="choice__emoji">{g.emoji}</span>
                    <span className="choice__label">{g.label}</span>
                  </button>
                ))}
              </div>
              <p className="muted tiny center">{view.votesIn} of {voters} voted</p>
            </>
          )}
        </section>
      )}

      {/* ---------------- the buzzer ---------------- */}
      {view.phase === 'round' && round && (
        <section className="stack center" style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          {mode === 'one-phone' ? (
            <>
              <RecordClock clip={round.clip} elapsed={elapsed} round={round.index} totalRounds={view.totalRounds} size={230} />
              <p className="muted center">Shout it out — the host keeps score.</p>
            </>
          ) : (
            <>
              <div className="row center" style={{ justifyContent: 'center', gap: '0.5rem' }}>
                <span className="pill pill--gold">Worth {pointsAtStage(round.stage)}</span>
                <span className="pill">{(Math.max(0, round.clip.limitMs - elapsed) / 1000).toFixed(1)}s left</span>
              </div>

              <button
                type="button"
                className={`buzzer ${canBuzz ? 'buzzer--armed' : ''}`}
                disabled={!canBuzz}
                onClick={() => send({ t: 'buzz' })}
              >
                {lockedOut
                  ? 'Out this round'
                  : alreadyIn
                    ? 'In!'
                    : status !== 'live'
                      ? 'Reconnecting…'
                      : someoneElse
                        ? `${someoneElse} is in`
                        : round.clip.status === 'playing'
                          ? 'Buzz'
                          : round.clip.status === 'ended'
                            ? 'Time’s up'
                            : 'Wait…'}
              </button>

              <p className="muted tiny center">
                {lockedOut
                  ? 'You’re out until the host lengthens the clip.'
                  : alreadyIn
                    ? 'Say it out loud.'
                    : status !== 'live'
                      ? 'Getting back into the room.'
                      : someoneElse
                        ? `${someoneElse} buzzed first. The host is judging.`
                        : round.clip.status === 'playing'
                          ? 'Hit it the moment you know.'
                          : round.clip.status === 'ended'
                            ? 'The clip ran out. The host decides what’s next.'
                            : round.clip.status === 'paused'
                              ? 'Paused. The host will start it again.'
                              : 'Buzzer goes live when the clip plays.'}
              </p>
            </>
          )}
        </section>
      )}

      {/* ---------------- reveal ---------------- */}
      {view.phase === 'reveal' && view.revealed && (
        <section className="panel">
          <Reveal
            track={view.revealed}
            winner={round?.winnerId ? view.players.find((p) => p.id === round.winnerId) : null}
            awarded={round?.awarded ?? null}
          />
        </section>
      )}

      {/* ---------------- finished ---------------- */}
      {view.phase === 'finished' && (
        <section className="panel stack center">
          <p className="eyebrow">That’s the lot</p>
          <h2 className="display" style={{ fontSize: '2rem', color: 'var(--sun)' }}>
            {winnerHeadline(view.players)}
          </h2>
          <Scoreboard players={view.players} round={null} hostId={view.hostId} />
        </section>
      )}

      {view.phase !== 'finished' && view.phase !== 'round' && (
        <section className="panel stack">
          <p className="eyebrow">Scores</p>
          <Scoreboard players={view.players} round={round} hostId={view.hostId} />
        </section>
      )}
    </main>
  )
}
