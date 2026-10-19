'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { NAME_MAX, cleanName, normaliseCode } from '@/game/rules'
import { LADDER, POINTS_WRONG } from '@/game/rules'
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from '@/lib/site'
import { readIdentity, writeIdentity } from '@/lib/useRoom'
import { usingOwnClientId } from '@/lib/spotify'

/** Rich-result data for the one page that is actually meant to be found. */
const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: SITE_NAME,
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  applicationCategory: 'GameApplication',
  operatingSystem: 'Any',
  browserRequirements: 'Requires JavaScript and a modern browser',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'GBP' },
  featureList: [
    'Play with one phone, or with everyone’s phones as buzzers',
    'Vote on the genre, with a host veto',
    'Buzzers that settle who got in first',
    `Scoring from ${LADDER[0].points} points down to ${LADDER[LADDER.length - 1].points}, and ${POINTS_WRONG} for a wrong answer`,
  ],
}

export default function Landing() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'host' | 'join' | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Read after mount: both live in localStorage, which the server render cannot see.
  const [ownApp, setOwnApp] = useState(false)
  useEffect(() => {
    setName(readIdentity().name)
    setOwnApp(usingOwnClientId())
  }, [])

  const remember = () => {
    const identity = readIdentity()
    writeIdentity({ playerId: identity.playerId, name: cleanName(name) })
  }

  async function startRoom() {
    setBusy('host')
    setError(null)
    remember()
    try {
      const res = await fetch('/api/room', { method: 'POST' })
      if (res.status === 429) throw new Error('Too many rooms opened from this connection. Give it a minute.')
      if (!res.ok) throw new Error()
      const { code: fresh } = (await res.json()) as { code: string }
      router.push(`/host/${fresh}`)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not open a room. Try that again.')
      setBusy(null)
    }
  }

  async function joinRoom(event: React.FormEvent) {
    event.preventDefault()
    const wanted = normaliseCode(code)
    if (wanted.length !== 4) return setError('Room codes are four characters.')
    if (!cleanName(name)) return setError('Put a name in first.')

    setBusy('join')
    setError(null)
    remember()
    try {
      const res = await fetch(`/api/room?code=${wanted}`)
      if (res.status === 429) {
        setError('Too many tries from this connection. Give it a minute.')
        setBusy(null)
        return
      }
      const { exists } = (await res.json()) as { exists: boolean }
      if (!exists) {
        setError(`Room ${wanted} isn’t live.`)
        setBusy(null)
        return
      }
      router.push(`/play/${wanted}`)
    } catch {
      setError('Could not reach that room.')
      setBusy(null)
    }
  }

  return (
    <main className="shell stack" style={{ gap: '2rem', minHeight: '100dvh', justifyContent: 'center' }}>
      <script
        type="application/ld+json"
        // Static, self-authored object — no user input reaches this.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
      />
      <header className="stack center" style={{ gap: '0.75rem' }}>
        <p className="eyebrow">Name it before the intro runs out</p>
        <h1 className="display titlecard" data-text="The Intros Game">
          The Intros Game
        </h1>
        <p className="muted" style={{ maxWidth: '46ch', margin: '0 auto' }}>
          Three seconds of a song. Shout it out. Get it wrong and it costs you.
        </p>
      </header>

      <div className="panel stack" style={{ maxWidth: '460px', width: '100%', margin: '0 auto' }}>
        <label className="stack" style={{ gap: '0.4rem' }}>
          <span className="eyebrow">What should we call you?</span>
          <input
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            // Generous: the browser counts UTF-16 units, and cleanName is the real cap.
            maxLength={NAME_MAX * 4}
            autoComplete="nickname"
          />
        </label>

        <button type="button" className="btn btn--hot btn--big btn--wide" onClick={startRoom} disabled={busy !== null}>
          {busy === 'host' ? 'Opening…' : 'Start a room'}
        </button>
        {/*
          A host does not know they need their own Spotify app until Spotify
          refuses them mid-party. Say so here, where there is time to fix it.
        */}
        <p className="muted tiny" style={{ textAlign: 'center' }}>
          {ownApp ? (
            <>
              Playing through your own Spotify app.{' '}
              <Link href="/setup" style={{ color: 'var(--volt)' }}>Change it</Link>
            </>
          ) : (
            <>
              Hosting? Spotify lets this site play for only a handful of accounts, so you’ll most likely need{' '}
              <Link href="/setup" style={{ color: 'var(--volt)', whiteSpace: 'nowrap' }}>your own Spotify app</Link>
              {' '}— two minutes, best done before the party.
            </>
          )}
        </p>

        <div className="row" style={{ gap: '0.75rem' }}>
          <span className="grow" style={{ height: 2, background: 'var(--ink-3)' }} />
          <span className="eyebrow">or join one</span>
          <span className="grow" style={{ height: 2, background: 'var(--ink-3)' }} />
        </div>

        <form className="stack" onSubmit={joinRoom}>
          <input
            className="field field--code"
            value={code}
            onChange={(e) => setCode(normaliseCode(e.target.value))}
            placeholder="CODE"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            aria-label="Room code"
          />
          <button type="submit" className="btn btn--go btn--wide" disabled={busy !== null}>
            {busy === 'join' ? 'Joining…' : 'Join'}
          </button>
        </form>

        {error && <p className="notice">{error}</p>}
      </div>
    </main>
  )
}
