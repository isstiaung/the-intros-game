'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { beginLogin, clearClientId, findClientId, getClientId, saveClientId, usingOwnClientId } from '@/lib/spotify'

/** Straight to the form, not the dashboard's front page. */
const CREATE_APP = 'https://developer.spotify.com/dashboard/create'

function Setup() {
  const params = useSearchParams()
  const [value, setValue] = useState('')
  const [own, setOwn] = useState(false)
  const [origin, setOrigin] = useState('')
  const [copied, setCopied] = useState<'uri' | 'link' | null>(null)
  const [linking, setLinking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const redirect = origin ? `${origin}/callback` : ''
  const saved = own ? getClientId() : null
  const handoff = saved && origin ? `${origin}/setup?client=${saved}` : ''

  useEffect(() => {
    // Both URLs have to match this deployment, so a fork gets its own.
    setOrigin(window.location.origin)
    setOwn(usingOwnClientId())
    // A ?client= link carries an app to a second device. It fills the box
    // rather than saving: switching apps without a tap would be a surprise.
    const handed = findClientId(params.get('client') ?? '')
    setValue(handed ?? (usingOwnClientId() ? getClientId() : ''))
  }, [params])

  const copy = async (text: string, what: 'uri' | 'link') => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      setTimeout(() => setCopied(null), 1800)
    } catch {
      setError('Copying failed — select the address and copy it by hand.')
    }
  }

  const link = async (e: React.FormEvent) => {
    e.preventDefault()
    const id = findClientId(value)
    if (!id) {
      setError('No client ID in that. Paste the address of the app’s page on the dashboard, or the ID itself: 32 letters and numbers.')
      return
    }
    if (!saveClientId(id)) {
      setError('Could not save it. Browser storage may be blocked.')
      return
    }
    setError(null)
    setOwn(true)
    setLinking(true)
    // Saving and linking are one tap: a wrong redirect URI then shows up on
    // Spotify's page right now, not at the party.
    await beginLogin('/')
  }

  return (
    <main className="shell stack" style={{ maxWidth: '720px', paddingBottom: '4rem' }}>
      <header className="stack" style={{ gap: '0.5rem' }}>
        <p className="eyebrow">Setup</p>
        <h1 className="display" style={{ fontSize: 'clamp(1.8rem,6vw,2.8rem)' }}>Use your own Spotify</h1>
        <p className="muted">
          Spotify only lets an app serve a handful of people unless it belongs to you. Point this at an
          app of your own and that limit is yours. Two taps here, one form there.
        </p>
      </header>

      <section className="panel stack">
        <p className="eyebrow">1 · Create the app</p>
        <p>
          This button copies the redirect address below and opens Spotify’s form in a new tab. Name the
          app anything, paste the address into <strong>Redirect URIs</strong>, tick <strong>Web API</strong>{' '}
          and <strong>Web Playback SDK</strong>, and save.
        </p>
        <a
          className="btn btn--gold btn--big"
          style={{ alignSelf: 'flex-start' }}
          href={CREATE_APP}
          target="_blank"
          rel="noreferrer"
          onClick={() => { if (redirect) void copy(redirect, 'uri') }}
        >
          {copied === 'uri' ? 'Copied — Spotify is open' : 'Copy address & open Spotify'}
        </a>
        <div className="row" style={{ gap: '0.5rem' }}>
          <code
            className="field grow"
            style={{ display: 'block', overflowX: 'auto', whiteSpace: 'nowrap', padding: '0.8rem 1rem' }}
          >
            {redirect || '…'}
          </code>
          <button type="button" className="btn btn--ghost" onClick={() => { if (redirect) void copy(redirect, 'uri') }}>
            Copy again
          </button>
        </div>
        <p className="muted tiny">
          The address must match character for character — same <code>https://</code>, no trailing slash.
          If Spotify later says <em>INVALID_CLIENT: Invalid redirect URI</em>, this line is why.
        </p>
      </section>

      <section className="panel stack">
        <p className="eyebrow">2 · Paste the app’s address back</p>
        <p>
          Once it’s saved you’re on the app’s page. Copy the address bar and paste it here — the client ID
          is in it. The ID itself works too.
        </p>
        <form className="row" style={{ gap: '0.5rem' }} onSubmit={link}>
          <input
            className="field grow"
            value={value}
            onChange={(e) => { setValue(e.target.value); setError(null) }}
            placeholder="developer.spotify.com/dashboard/…"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            disabled={linking}
          />
          <button type="submit" className="btn btn--go" disabled={linking}>
            {linking ? 'Off to Spotify…' : 'Save & link Spotify'}
          </button>
        </form>
        {error && <p className="notice">{error}</p>}
        <p className="muted tiny">
          The ID is public — login uses PKCE, so there is no secret. It stays in this browser and never
          reaches the server.
        </p>
      </section>

      {own && saved && (
        <section className="panel stack">
          <p className="pill pill--go" style={{ alignSelf: 'flex-start' }}>Using your own app</p>
          <p className="muted tiny">
            Hosting from another phone or laptop later? Open this link there and it fills the box in.
          </p>
          <div className="row" style={{ gap: '0.5rem' }}>
            <code
              className="field grow"
              style={{ display: 'block', overflowX: 'auto', whiteSpace: 'nowrap', padding: '0.8rem 1rem' }}
            >
              {handoff}
            </code>
            <button type="button" className="btn btn--ghost" onClick={() => void copy(handoff, 'link')}>
              {copied === 'link' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </section>
      )}

      <p className="muted tiny">
        Playing needs <strong>Spotify Premium</strong> on the account you link — Spotify’s licensing, not a
        setting. Create the app from that same account. Only the host needs it; everyone else joins with
        the room code.
      </p>

      <div className="row">
        <Link className="btn btn--hot" href="/">Start a room</Link>
        {own && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => { clearClientId(); setOwn(false); setValue(''); setError(null) }}
          >
            Use this site’s own app instead
          </button>
        )}
      </div>
    </main>
  )
}

export default function SetupPage() {
  // useSearchParams needs a boundary in the app router.
  return (
    <Suspense fallback={null}>
      <Setup />
    </Suspense>
  )
}
