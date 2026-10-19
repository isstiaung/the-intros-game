'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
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
  const [copied, setCopied] = useState<string | null>(null)
  /** Which copy button failed. Its error sits beside it, not down in section 2. */
  const [copyFailed, setCopyFailed] = useState<string | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [linking, setLinking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const redirect = origin ? `${origin}/callback` : ''
  const saved = own ? getClientId() : null
  const handoff = saved && origin ? `${origin}/setup?client=${saved}` : ''

  // Spotify's form, field by field, in its own order. Every value it wants is
  // here to copy, so the host types nothing on their side but a paste.
  const spotifyForm: { label: string; value: string; note?: string; required?: boolean }[] = [
    { label: 'App name', value: 'The Intros Game', required: true },
    {
      label: 'App description',
      value: 'Plays song intros for a party music quiz. Only I log in; the room just guesses.',
      required: true,
    },
    { label: 'Website', value: origin, note: 'Optional. Fine to leave blank.' },
    {
      label: 'Redirect URIs',
      value: redirect,
      required: true,
      note: 'Paste it, then press Add — the field has its own Add button, and Save ignores what isn’t added.',
    },
  ]

  useEffect(() => {
    // Both URLs have to match this deployment, so a fork gets its own.
    setOrigin(window.location.origin)
    setOwn(usingOwnClientId())
    // A ?client= link carries an app to a second device. It fills the box
    // rather than saving: switching apps without a tap would be a surprise.
    const handed = findClientId(params.get('client') ?? '')
    setValue(handed ?? (usingOwnClientId() ? getClientId() : ''))
  }, [params])

  /**
   * `what` is the value copied, which every button showing it lights up for;
   * `from` is the button pressed, which is where a failure is reported.
   */
  const copy = async (text: string, what: string, from = what) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopyFailed(null)
      setCopied(what)
      // One timer: a second copy inside the window used to be cleared early by the first's.
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(null), 1800)
    } catch {
      setCopyFailed(from)
    }
  }

  const copyError = (from: string, message = 'Copying didn’t work here — select it and copy it by hand.') =>
    copyFailed === from && (
      <span className="notice tiny" role="status">
        {message}
      </span>
    )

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
    try {
      await beginLogin('/')
    } catch {
      // PKCE needs the browser's crypto, which only a secure page gets: over
      // plain http on a LAN address this threw and left the button stuck.
      setLinking(false)
      setError('Couldn’t start the Spotify login in this browser. Away from localhost it needs https; open the site that way and try again.')
    }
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
          This button copies the redirect address and opens Spotify’s <strong>Create app</strong> form in a
          new tab. The form is mirrored below in the same order, with everything it asks for ready to copy.
        </p>
        <a
          className="btn btn--gold btn--big"
          style={{ alignSelf: 'flex-start' }}
          href={CREATE_APP}
          target="_blank"
          rel="noreferrer"
          onClick={() => { if (redirect) void copy(redirect, 'Redirect URIs', 'open') }}
        >
          {copied === 'Redirect URIs' ? 'Copied — Spotify is open' : 'Copy address & open Spotify'}
        </a>
        {copyError(
          'open',
          `Spotify is open, but copying didn’t work here — copy the redirect URI from step ${spotifyForm.findIndex((f) => f.label === 'Redirect URIs') + 1} by hand.`,
        )}

        {/*
          Numbered by hand: each step is a flex column, and a flex item draws no
          list marker, so the step numbers had quietly vanished. role="list"
          keeps it a list for Safari's screen reader, which stops treating a
          list as one once its markers are turned off.
        */}
        <ol className="stack" role="list" style={{ margin: 0, padding: 0, listStyle: 'none', gap: '0.9rem' }}>
          {spotifyForm.map((field, i) => (
            <li key={field.label} className="stack" style={{ gap: '0.35rem' }}>
              <span>
                <span className="mono muted">{i + 1}.</span> <strong>{field.label}</strong>
                {field.required ? <span style={{ color: 'var(--shock)' }}> *</span> : ''}
              </span>
              <div className="row" style={{ gap: '0.5rem' }}>
                <code
                  className="field grow"
                  style={{ display: 'block', overflowX: 'auto', whiteSpace: 'nowrap', padding: '0.7rem 0.9rem' }}
                >
                  {field.value || '…'}
                </code>
                <button
                  type="button"
                  className={`btn ${copied === field.label ? 'btn--go' : 'btn--ghost'}`}
                  disabled={!field.value}
                  onClick={() => void copy(field.value, field.label)}
                >
                  {copied === field.label ? 'Copied' : 'Copy'}
                </button>
              </div>
              {copyError(field.label)}
              {field.note && <span className="muted tiny">{field.note}</span>}
            </li>
          ))}
          <li className="stack" style={{ gap: '0.35rem' }}>
            <span>
              <span className="mono muted">{spotifyForm.length + 1}.</span>{' '}
              <strong>Which API/SDKs are you planning to use?</strong>
            </span>
            <span className="muted tiny">
              Tick <strong>Web API</strong> and <strong>Web Playback SDK</strong>. Leave the rest.
            </span>
          </li>
          <li className="stack" style={{ gap: '0.35rem' }}>
            <span>
              <span className="mono muted">{spotifyForm.length + 2}.</span> <strong>Agree and save</strong>
            </span>
            <span className="muted tiny">
              Tick <em>I understand and agree with Spotify’s Developer Terms of Service and Design Guidelines</em>,
              then <strong>Save</strong>.
            </span>
          </li>
        </ol>

        <p className="muted tiny">
          The redirect address must match character for character — same <code>https://</code>, no trailing
          slash. If Spotify later says <em>INVALID_CLIENT: Invalid redirect URI</em>, that line is why.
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
            aria-label="Your Spotify app’s address, or its client ID"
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
          {copyError('link')}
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
