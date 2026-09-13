'use client'

import Link from 'next/link'
import { beginLogin, getClientId, logout, usingOwnClientId } from '@/lib/spotify'
import type { SpotifyUser } from '@/lib/spotify'
import type { PlayerState } from '@/lib/useSpotify'

interface Props {
  spotify: {
    linked: boolean
    user: SpotifyUser | null
    state: PlayerState
    deviceId: string | null
    error: string | null
  }
}

/**
 * The host's Spotify status, and the one place anything can go wrong with it.
 * Every state says what happened and what to do about it, because a host
 * staring at a dead play button mid-party is the worst possible failure.
 */
export function SpotifyGate({ spotify }: Props) {
  if (!getClientId()) {
    return (
      <div className="panel stack">
        <p className="eyebrow">Spotify isn’t set up yet</p>
        <p>The music plays through Spotify, so this needs an app to authenticate against.</p>
        <Link className="btn btn--go" style={{ alignSelf: 'flex-start' }} href="/setup">
          Set it up — about two minutes
        </Link>
        <p className="muted tiny">
          Self-hosting? Set <code>NEXT_PUBLIC_SPOTIFY_CLIENT_ID</code> instead and every host is covered.
        </p>
      </div>
    )
  }

  if (!spotify.linked) {
    return (
      <div className="panel stack">
        <p className="eyebrow">Before anything will play</p>
        <p>The music comes out of this device, so it needs your Spotify. Nobody else has to link a thing.</p>
        <button
          type="button"
          className="btn btn--go btn--big"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => beginLogin(window.location.pathname)}
        >
          Link Spotify
        </button>
        <p className="muted tiny">
          Premium is required to stream — that&rsquo;s Spotify&rsquo;s rule, not ours.{' '}
          {!usingOwnClientId() && (
            <>
              Hitting a limit, or want your own quota? <Link href="/setup" style={{ color: 'var(--volt)' }}>use your own Spotify app</Link>.
            </>
          )}
        </p>
      </div>
    )
  }

  if (spotify.state === 'not-registered') {
    return (
      <div className="panel stack">
        <p className="notice">
          Spotify let <strong>{spotify.user?.name ?? 'this account'}</strong> log in but won&rsquo;t serve it:
          {usingOwnClientId()
            ? ' it isn’t the owner of the app you set up, and isn’t on that app’s user list.'
            : ' this site’s Spotify app has a handful of seats and this account isn’t in one.'}
        </p>
        <div className="row" style={{ gap: '0.5rem' }}>
          <Link className="btn btn--go" href="/setup">
            {usingOwnClientId() ? 'Check your app' : 'Use your own app — two minutes'}
          </Link>
          <button type="button" className="btn btn--ghost" onClick={() => { logout(); location.reload() }}>
            Use a different account
          </button>
        </div>
      </div>
    )
  }

  if (spotify.state === 'no-premium') {
    return (
      <div className="panel stack">
        <p className="notice">
          <strong>{spotify.user?.name}</strong> is on Spotify Free, which can&rsquo;t stream to other apps. Premium is
          needed to play the clips.
        </p>
        <button type="button" className="btn btn--ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { logout(); location.reload() }}>
          Use a different account
        </button>
      </div>
    )
  }

  if (spotify.state === 'error') {
    return (
      <div className="panel stack">
        <p className="notice">{spotify.error ?? 'Spotify hit a problem.'}</p>
        <button type="button" className="btn btn--ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { logout(); location.reload() }}>
          Link Spotify again
        </button>
      </div>
    )
  }

  return (
    <div className="row" style={{ gap: '0.5rem' }}>
      <span className={`pill ${spotify.state === 'ready' ? 'pill--go' : ''}`}>
        {spotify.state === 'ready' ? `Spotify ready · ${spotify.user?.name ?? ''}` : 'Waking the player…'}
      </span>
      {/* The way off a borrowed laptop, without making every host log in twice. */}
      <button
        type="button"
        className="btn btn--ghost"
        style={{ padding: '0.25rem 0.7rem', fontSize: '0.68rem' }}
        onClick={() => {
          logout()
          location.reload()
        }}
      >
        Unlink
      </button>
    </div>
  )
}
