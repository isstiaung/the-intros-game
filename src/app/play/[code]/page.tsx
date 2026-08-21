'use client'

import { use, useCallback, useEffect, useState } from 'react'
import { MODE_COPY, cleanName, pointsAtStage } from '@/game/rules'
import { Record as RecordClock } from '@/components/Record'
import { Reveal } from '@/components/Reveal'
import { Scoreboard } from '@/components/Scoreboard'
import { useClipAudio, useClipClock } from '@/lib/useClip'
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

  const { view, status, send, serverNow } = useRoom({
    code: roomCode,
    name,
    asHost: false,
    onBuzz,
    enabled: joined,
  })

  const round = view?.round ?? null
  const mode = view?.mode ?? 'one-phone'
  const copy = MODE_COPY[mode]
  const elapsed = useClipClock(round?.clip ?? null, serverNow)

  const { arm, armed } = useClipAudio({
    src: view?.clipUrl ?? null,
    clip: round?.clip ?? null,
    serverNow,
    // Only Down the Line puts sound on player devices.
    active: copy.audioOnPlayers,
  })

  const me = view?.players.find((p) => p.id === view.you.id) ?? null
  const unclaimed = view?.players.filter((p) => !p.claimed) ?? []
  const lockedOut = round?.lockedOut.includes(view?.you.id ?? '') ?? false
  const alreadyIn = round?.buzzes.some((b) => b.playerId === view?.you.id && b.verdict === 'pending') ?? false
  const canBuzz =
    view?.phase === 'round' && round?.clip.status === 'playing' && !lockedOut && !alreadyIn && !round?.winnerId

  /* ---------------- name gate ---------------- */
  if (!joined) {
    return (
      <main className="shell stack" style={{ minHeight: '100dvh', justifyContent: 'center', maxWidth: '440px' }}>
        <header className="stack center">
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
              maxLength={16}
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
        <p className="eyebrow">{status === 'lost' ? 'Reconnecting…' : 'Finding the room…'}</p>
        <p className="code-shout">{roomCode}</p>
      </main>
    )
  }

  return (
    <main className="shell stack" style={{ maxWidth: '520px', minHeight: '100dvh' }}>
      <div className="flash" data-on={flash} />

      <header className="spread">
        <div className="row" style={{ gap: '0.5rem' }}>
          <span className="pill pill--gold">{view.code}</span>
          <span className={`pill ${status === 'live' ? 'pill--go' : 'pill--hot'}`}>
            {status === 'live' ? 'In' : 'Reconnecting'}
          </span>
        </div>
        {me && (
          <span className="row" style={{ gap: '0.5rem' }}>
            <strong>{me.name}</strong>
            <span className="display" style={{ fontSize: '1.4rem', color: 'var(--sun)' }}>{me.score}</span>
          </span>
        )}
      </header>

      {/* Down the Line needs one real tap before a phone will make noise. */}
      {copy.audioOnPlayers && !armed && (
        <button type="button" className="btn btn--gold btn--wide" onClick={arm}>
          Tap once to turn the sound on
        </button>
      )}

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
              <p className="muted tiny center">{view.votesIn} of {view.players.length} voted</p>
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
                {lockedOut ? 'Out this round' : alreadyIn ? 'In!' : round.clip.status === 'playing' ? 'Buzz' : 'Wait…'}
              </button>

              <p className="muted tiny center">
                {lockedOut
                  ? 'You’re out until the host lengthens the clip.'
                  : alreadyIn
                    ? 'Say it out loud.'
                    : round.clip.status === 'playing'
                      ? 'Hit it the moment you know.'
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
            {[...view.players].sort((a, b) => b.score - a.score)[0]?.name ?? 'Nobody'} wins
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
