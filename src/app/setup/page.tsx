'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { clearClientId, getClientId, isClientId, saveClientId, usingOwnClientId } from '@/lib/spotify'

export default function SetupPage() {
  const [value, setValue] = useState('')
  const [own, setOwn] = useState(false)
  const [redirect, setRedirect] = useState('')
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // The URI has to match this deployment, so a fork gets its own.
    setRedirect(`${window.location.origin}/callback`)
    setOwn(usingOwnClientId())
    if (usingOwnClientId()) setValue(getClientId())
  }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(redirect)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Copying failed — select the address above and copy it by hand.')
    }
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    if (!isClientId(value)) {
      setError('That doesn’t look like a client ID. It’s 32 letters and numbers, no spaces.')
      return
    }
    if (!saveClientId(value)) {
      setError('Could not save it. Browser storage may be blocked.')
      return
    }
    setError(null)
    setOwn(true)
    setSaved(true)
  }

  return (
    <main className="shell stack" style={{ maxWidth: '720px', paddingBottom: '4rem' }}>
      <header className="stack" style={{ gap: '0.5rem' }}>
        <p className="eyebrow">Setup</p>
        <h1 className="display" style={{ fontSize: 'clamp(1.8rem,6vw,2.8rem)' }}>Use your own Spotify</h1>
        <p className="muted">
          The music plays through Spotify, and Spotify only lets an app serve a handful of people
          unless it belongs to you. Point this at your own Spotify app and that limit is yours, not
          somebody else’s. It takes about two minutes.
        </p>
      </header>

      <section className="panel stack">
        <p className="eyebrow">1 · Create an app</p>
        <p>
          Go to{' '}
          <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer" style={{ color: 'var(--volt)' }}>
            developer.spotify.com/dashboard
          </a>{' '}
          and hit <strong>Create app</strong>. Any name and description will do.
        </p>
      </section>

      <section className="panel stack">
        <p className="eyebrow">2 · Add this exact redirect URI</p>
        <p className="muted tiny">
          This is the one step that goes wrong. It must match character for character — same
          <code> https://</code>, no trailing slash.
        </p>
        <div className="row" style={{ gap: '0.5rem' }}>
          <code
            className="field grow"
            style={{ display: 'block', overflowX: 'auto', whiteSpace: 'nowrap', padding: '0.8rem 1rem' }}
          >
            {redirect || '…'}
          </code>
          <button type="button" className="btn btn--gold" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <p className="muted tiny">
          Tick <strong>Web API</strong> and <strong>Web Playback SDK</strong> when it asks which APIs you’ll use.
          If you get <em>INVALID_CLIENT: Invalid redirect URI</em> later, this line is why.
        </p>
      </section>

      <section className="panel stack">
        <p className="eyebrow">3 · Paste the client ID</p>
        <p className="muted tiny">
          From the app’s settings. It’s public — there is no secret to keep, because login uses PKCE.
          It stays in this browser and is never sent to the server.
        </p>
        <form className="row" style={{ gap: '0.5rem' }} onSubmit={save}>
          <input
            className="field grow"
            value={value}
            onChange={(e) => { setValue(e.target.value); setSaved(false) }}
            placeholder="32 letters and numbers"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
          />
          <button type="submit" className="btn btn--go">Save</button>
        </form>
        {error && <p className="notice">{error}</p>}
        {saved && <p className="pill pill--go" style={{ alignSelf: 'flex-start' }}>Saved — you’re using your own app</p>}
      </section>

      <section className="panel stack">
        <p className="eyebrow">One more thing</p>
        <p className="muted tiny">
          Playing needs <strong>Spotify Premium</strong> on whichever account you link. That’s Spotify’s
          licensing, not a setting — the playback SDK refuses to stream to a free account. Only the host
          needs it; everyone else just joins with the room code.
        </p>
      </section>

      <div className="row">
        <Link className="btn btn--hot btn--big" href="/">Start a room</Link>
        {own && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => { clearClientId(); setOwn(false); setValue(''); setSaved(false) }}
          >
            Use this site’s own app instead
          </button>
        )}
      </div>
    </main>
  )
}
