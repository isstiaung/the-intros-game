'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { getMe, getToken, isLinked, pausePlayback, playTrack, resume, type SpotifyUser } from '@/lib/spotify'
import { elapsedFrom } from '@/lib/useClip'
import type { ClipState, Track } from '@/game/types'

const SDK_SRC = 'https://sdk.scdn.co/spotify-player.js'

/* The SDK attaches itself to window and announces readiness through a global. */
declare global {
  interface Window {
    Spotify?: {
      Player: new (opts: {
        name: string
        getOAuthToken: (cb: (token: string) => void) => void
        volume?: number
      }) => SpotifyPlayer
    }
    onSpotifyWebPlaybackSDKReady?: () => void
  }
}

interface SpotifyPlayer {
  connect(): Promise<boolean>
  disconnect(): void
  addListener(event: string, cb: (payload: never) => void): void
}

let sdkPromise: Promise<void> | null = null

function loadSdk(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if (window.Spotify) return Promise.resolve()
  if (sdkPromise) return sdkPromise

  sdkPromise = new Promise<void>((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve()
    const script = document.createElement('script')
    script.src = SDK_SRC
    script.async = true
    script.onerror = () => reject(new Error('Could not load the Spotify player.'))
    document.body.appendChild(script)
  })
  return sdkPromise
}

export type PlayerState = 'idle' | 'connecting' | 'ready' | 'no-premium' | 'error'

/**
 * Owns the host's Spotify session and their in-browser playback device.
 *
 * The SDK only works for Premium accounts — that is Spotify's licensing, not a
 * flag we can set — so a free account is detected up front and told plainly
 * rather than left staring at a player that never starts.
 */
export function useSpotify(enabled: boolean) {
  const [linked, setLinked] = useState(false)
  const [user, setUser] = useState<SpotifyUser | null>(null)
  const [state, setState] = useState<PlayerState>('idle')
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const playerRef = useRef<SpotifyPlayer | null>(null)

  useEffect(() => setLinked(isLinked()), [])

  useEffect(() => {
    if (!enabled || !linked) return
    let cancelled = false

    ;(async () => {
      const me = await getMe()
      if (cancelled) return
      if (!me) {
        setState('error')
        setError('Spotify session expired. Link it again.')
        return
      }
      setUser(me)

      if (me.product !== 'premium') {
        setState('no-premium')
        return
      }

      setState('connecting')
      try {
        await loadSdk()
        if (cancelled || !window.Spotify) return

        const player = new window.Spotify.Player({
          name: 'The Intros Game',
          getOAuthToken: (cb) => {
            void getToken().then((t) => t && cb(t))
          },
          volume: 0.8,
        })
        playerRef.current = player

        player.addListener('ready', ((payload: { device_id: string }) => {
          if (cancelled) return
          setDeviceId(payload.device_id)
          setState('ready')
        }) as never)

        player.addListener('not_ready', (() => setDeviceId(null)) as never)

        const fail = (message: string) => ((payload: { message?: string }) => {
          if (cancelled) return
          setState('error')
          setError(payload?.message || message)
        }) as never

        player.addListener('initialization_error', fail('The browser blocked the Spotify player.'))
        player.addListener('authentication_error', fail('Spotify rejected the session. Link it again.'))
        player.addListener('account_error', fail('That account cannot stream. Spotify Premium is required.'))

        await player.connect()
      } catch (err) {
        if (!cancelled) {
          setState('error')
          setError((err as Error).message)
        }
      }
    })()

    return () => {
      cancelled = true
      playerRef.current?.disconnect()
      playerRef.current = null
    }
  }, [enabled, linked])

  const refresh = useCallback(() => setLinked(isLinked()), [])

  return { linked, user, state, deviceId, error, refresh }
}

/* ------------------------------------------------------------------ */

interface PlaybackOptions {
  deviceId: string | null
  track: Track | null
  clip: ClipState | null
  roundKey: string
  serverNow: () => number
  onEnded: () => void
}

/**
 * Drives Spotify from the room's clip state.
 *
 * Every rung of the ladder restarts the track at position 0 — a longer clue is
 * more of the same opening, not a continuation — so the clip really is the
 * intro rather than an arbitrary excerpt.
 */
export function useSpotifyPlayback({ deviceId, track, clip, roundKey, serverNow, onEnded }: PlaybackOptions) {
  const startedRef = useRef<string | null>(null)
  const endedRef = useRef(false)
  const endedCb = useRef(onEnded)
  endedCb.current = onEnded

  useEffect(() => {
    startedRef.current = null
    endedRef.current = false
  }, [roundKey])

  useEffect(() => {
    if (!deviceId || !track || !clip) return

    if (clip.status !== 'playing') {
      if (startedRef.current === roundKey) void pausePlayback(deviceId)
      return
    }

    const elapsed = elapsedFrom(clip, serverNow())
    if (startedRef.current !== roundKey) {
      startedRef.current = roundKey
      void playTrack(deviceId, track.uri, 0)
    } else {
      void resume(deviceId, elapsed)
    }

    // Stop on the rung's limit. The server is authoritative, but the host's
    // device is what has to physically go quiet.
    let frame = 0
    const watch = () => {
      const now = elapsedFrom(clip, serverNow())
      if (now >= clip.limitMs) {
        if (!endedRef.current) {
          endedRef.current = true
          void pausePlayback(deviceId)
          endedCb.current()
        }
        return
      }
      frame = requestAnimationFrame(watch)
    }
    frame = requestAnimationFrame(watch)
    return () => cancelAnimationFrame(frame)
  }, [deviceId, track, clip, roundKey, serverNow])
}
