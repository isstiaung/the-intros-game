'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getMe,
  getToken,
  isLinked,
  NOT_REGISTERED,
  pausePlayback,
  playTrack,
  resume,
  type SpotifyUser,
} from '@/lib/spotify'
import { elapsedFrom } from '@/lib/useClip'
import type { ClipState, Track } from '@/game/types'

const SDK_SRC = 'https://sdk.scdn.co/spotify-player.js'

const PLAYER_GONE = 'Spotify’s player didn’t come back. Refresh the page to reconnect.'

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

interface SpotifyPlaybackState {
  paused: boolean
  position: number
}

interface SpotifyPlayer {
  connect(): Promise<boolean>
  disconnect(): void
  addListener(event: string, cb: (payload: never) => void): void
  getCurrentState(): Promise<SpotifyPlaybackState | null>
  /** Unlocks audio on browsers that only allow playback from a user gesture. */
  activateElement?(): Promise<void>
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

export type PlayerState = 'idle' | 'connecting' | 'ready' | 'no-premium' | 'not-registered' | 'error'

/**
 * Every way a clip can end up silent. Each used to fail without a word while
 * the room showed a clip running.
 */
export type PlaybackIssueKind =
  | 'play-rejected' // Spotify refused the play command outright
  | 'no-audio' // Spotify accepted it, and nothing came out
  | 'playback-error' // the SDK could not load or play the track
  | 'autoplay-blocked' // the browser would not let audio start
  | 'device-lost' // Spotify dropped this browser as a playback device

export interface PlaybackIssue {
  kind: PlaybackIssueKind
  /** Spotify's own reason or message, when it gave one. */
  reason: string | null
  status: number | null
  trackId: string | null
  at: number
}

export const playbackIssue = (kind: PlaybackIssueKind, extra: Partial<PlaybackIssue> = {}): PlaybackIssue => ({
  kind,
  reason: null,
  status: null,
  trackId: null,
  at: Date.now(),
  ...extra,
})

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
  const [problem, setProblem] = useState<PlaybackIssue | null>(null)
  const playerRef = useRef<SpotifyPlayer | null>(null)
  /** When the SDK last reported this device starting to produce sound. */
  const lastStartRef = useRef(0)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const giveUpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Whether the device is registered and able to play right now. */
  const readyRef = useRef(false)

  useEffect(() => setLinked(isLinked()), [])

  /**
   * Gets the device back after Spotify drops it.
   *
   * `hard` is for a 404: Spotify's Web API has forgotten the device even though
   * the SDK may still think it is connected, and connecting an already-connected
   * player can resolve without ever firing `ready` — stranding the host with no
   * device for the rest of the game. So the old session is dropped first to
   * force a fresh registration. A soft drop (not_ready) is usually a network
   * blip the SDK recovers from on its own, so that is only forced if it doesn't.
   * Either way the host is told plainly if the player never returns.
   */
  const reconnect = useCallback((hard: boolean) => {
    const player = playerRef.current
    if (!player) return
    clearTimeout(reconnectTimer.current)
    clearTimeout(giveUpTimer.current)
    readyRef.current = false
    setDeviceId(null)
    setState('connecting')

    const giveUp = () => {
      if (readyRef.current) return
      setState('error')
      setError(PLAYER_GONE)
    }
    const reRegister = () => {
      if (readyRef.current) return
      player.disconnect()
      void player.connect().then((ok) => {
        if (!ok) giveUp()
      })
    }

    reconnectTimer.current = setTimeout(reRegister, hard ? 800 : 8000)
    giveUpTimer.current = setTimeout(giveUp, hard ? 15_000 : 25_000)
  }, [])

  const raise = useCallback(
    (next: PlaybackIssue) => {
      setProblem(next)
      // A 404 on play means Spotify no longer knows this device.
      if (next.status === 404) reconnect(true)
    },
    [reconnect],
  )

  const clearProblem = useCallback(() => setProblem(null), [])

  useEffect(() => {
    if (!enabled || !linked) return
    let cancelled = false

    ;(async () => {
      // A network failure here used to reject unhandled and leave the host on
      // "Waiting for Spotify…" with no message and no way back but a reload.
      const me = await getMe().catch(() => undefined)
      if (cancelled) return
      if (me === undefined) {
        setState('error')
        setError('Could not reach Spotify. Check the connection, then link again.')
        return
      }
      if (me === NOT_REGISTERED) {
        setState('not-registered')
        return
      }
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
            void getToken()
              .catch(() => null)
              .then((token) => {
                if (token) return cb(token)
                // Never calling back leaves the SDK waiting forever in silence.
                if (cancelled) return
                setState('error')
                setError(isLinked() ? 'Could not reach Spotify. Check the connection and reload.' : 'Spotify session expired. Link it again.')
              })
          },
          volume: 0.8,
        })
        playerRef.current = player

        player.addListener('ready', ((payload: { device_id: string }) => {
          if (cancelled) return
          readyRef.current = true
          clearTimeout(reconnectTimer.current)
          clearTimeout(giveUpTimer.current)
          setDeviceId(payload.device_id)
          setState('ready')
          setProblem((p) => (p?.kind === 'device-lost' ? null : p))
        }) as never)

        // Used to null the device while the pill kept saying "ready". Ignored
        // while a reconnect is already under way: disconnecting to re-register
        // can raise not_ready itself, and reacting to that would loop forever.
        player.addListener('not_ready', (() => {
          if (cancelled || !readyRef.current) return
          setProblem(playbackIssue('device-lost'))
          reconnect(false)
        }) as never)

        player.addListener('player_state_changed', ((s: SpotifyPlaybackState | null) => {
          if (s && !s.paused) lastStartRef.current = Date.now()
        }) as never)

        const fatal = (message: string) =>
          ((payload: { message?: string }) => {
            if (cancelled) return
            setState('error')
            setError(payload?.message || message)
          }) as never

        player.addListener('initialization_error', fatal('The browser blocked the Spotify player.'))
        player.addListener('authentication_error', fatal('Spotify rejected the session. Link it again.'))
        player.addListener('account_error', fatal('That account cannot stream. Spotify Premium is required.'))

        // Announced by the SDK but never listened for, until now. They leave the
        // player usable, so they are reported rather than ending the session.
        player.addListener('playback_error', ((payload: { message?: string }) => {
          if (!cancelled) setProblem(playbackIssue('playback-error', { reason: payload?.message ?? null }))
        }) as never)
        player.addListener('autoplay_failed', (() => {
          if (!cancelled) setProblem(playbackIssue('autoplay-blocked'))
        }) as never)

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
      readyRef.current = false
      clearTimeout(reconnectTimer.current)
      clearTimeout(giveUpTimer.current)
      playerRef.current?.disconnect()
      playerRef.current = null
    }
  }, [enabled, linked, reconnect])

  const refresh = useCallback(() => setLinked(isLinked()), [])

  /** Spotify's own view of playback, used to time the clip against real audio. */
  const getPlaybackState = useCallback(async () => {
    try {
      return (await playerRef.current?.getCurrentState()) ?? null
    } catch {
      return null
    }
  }, [])

  /** Whether the SDK has reported this device making sound since `t`. */
  const startedAfter = useCallback((t: number) => lastStartRef.current >= t, [])

  /**
   * Call this inside a click handler. Browsers with autoplay rules only let
   * audio start from a genuine user gesture, and our play request travels
   * through Spotify's servers — nowhere near the click — so the SDK's audio
   * element has to be unlocked here first.
   */
  const activate = useCallback(() => {
    const unlocking = playerRef.current?.activateElement?.()
    if (unlocking) void unlocking.catch(() => {})
  }, [])

  return {
    linked,
    user,
    state,
    deviceId,
    error,
    refresh,
    getPlaybackState,
    startedAfter,
    activate,
    reconnect,
    problem,
    raise,
    clearProblem,
  }
}

/* ------------------------------------------------------------------ */

interface PlaybackOptions {
  deviceId: string | null
  track: Track | null
  clip: ClipState | null
  roundKey: string
  serverNow: () => number
  onEnded: () => void
  /** Spotify's own playback state, for timing the clip against real audio. */
  getPlaybackState: () => Promise<{ paused: boolean; position: number } | null>
  /** Whether the SDK has reported sound since the given moment. */
  startedAfter: (t: number) => boolean
  /** Fires the moment sound actually starts, so the countdown can be re-stamped. */
  onStarted: () => void
  /** Spotify refused the play, or accepted it and nothing came out. */
  onProblem: (issue: PlaybackIssue) => void
  /** Leave the audio alone — the host is playing the whole song to the room. */
  holdAudio?: boolean
}

/** How long to wait for sound before calling a start failed. */
const START_TIMEOUT_MS = 4000

/**
 * Drives Spotify from the room's clip state.
 *
 * Every rung of the ladder restarts the track at position 0 — a longer clue is
 * more of the same opening, not a continuation — so the clip really is the
 * intro rather than an arbitrary excerpt.
 */
export function useSpotifyPlayback({
  deviceId,
  track,
  clip,
  roundKey,
  serverNow,
  onEnded,
  getPlaybackState,
  startedAfter,
  onStarted,
  onProblem,
  holdAudio = false,
}: PlaybackOptions) {
  const startedRef = useRef<string | null>(null)
  const endedRef = useRef(false)
  /** Whether this device may currently be making a sound we asked for. */
  const soundingRef = useRef(false)
  /** The exact clip stamp last acted on, so a re-broadcast of it does nothing. */
  const actedRef = useRef<string | null>(null)
  const confirmedRef = useRef<string | null>(null)
  /** The device this take's sound was confirmed on. A new device has nothing loaded. */
  const confirmedDeviceRef = useRef<string | null>(null)
  /** The take allowed to report on itself; a newer take retires older checks. */
  const liveKeyRef = useRef(roundKey)
  /** The clip's status, for checks that outlive the effect that started them. */
  const statusRef = useRef<ClipState['status'] | null>(clip?.status ?? null)
  const endedCb = useRef(onEnded)
  const startedCb = useRef(onStarted)
  const problemCb = useRef(onProblem)
  endedCb.current = onEnded
  startedCb.current = onStarted
  problemCb.current = onProblem

  useEffect(() => {
    liveKeyRef.current = roundKey
    startedRef.current = null
    endedRef.current = false
    confirmedRef.current = null
    confirmedDeviceRef.current = null
  }, [roundKey])

  useEffect(() => {
    statusRef.current = clip?.status ?? null
    if (!deviceId) return

    if (!track || !clip || clip.status !== 'playing') {
      /*
       * Whatever this device was asked to play must stop: the clip paused or
       * ended, a fresh cue replaced it (Again, a longer rung), or Stop tore the
       * round down. This used to key off the take, which a new cue had already
       * reset, so a rung change mid-clip left the song running under the new
       * clue, and Stop left it running under the scores.
       */
      if (soundingRef.current && !holdAudio) {
        soundingRef.current = false
        void pausePlayback(deviceId)
      }
      return
    }

    let cancelled = false
    let frame = 0
    const key = roundKey

    /**
     * Loads this take's track at `positionMs` and confirms sound really starts.
     *
     * Asking Spotify to play and hearing sound are not the same moment: the
     * request is a round trip and the track still has to buffer. Once Spotify
     * reports playback the server re-stamps the clock, so the countdown matches
     * the audio.
     *
     * The check is not tied to this effect's lifetime. On a short rung the clip
     * ends — changing `clip` and tearing the effect down — before a failed start
     * could be noticed, and that must still be reported. A pause is different:
     * the host's own, or a buzz freezing the clip, means sound is not wanted, so
     * the check stands down rather than crying silence.
     */
    const start = (positionMs: number) => {
      void (async () => {
        const sentAt = Date.now()
        const result = await playTrack(deviceId, track.uri, positionMs)
        if (liveKeyRef.current !== key) return
        if (!result.ok) {
          problemCb.current(
            playbackIssue('play-rejected', { reason: result.reason, status: result.status, trackId: track.id }),
          )
          return
        }

        // Counted from when Spotify accepted the command, and checked at least
        // once: a slow or rate-limited request must not use up the wait before
        // the sound has had any chance to start.
        const deadline = Date.now() + START_TIMEOUT_MS
        do {
          const status = statusRef.current
          if (liveKeyRef.current !== key || status === 'paused' || status === 'cued') return
          const state = await getPlaybackState()
          if ((state && !state.paused) || startedAfter(sentAt)) {
            confirmedDeviceRef.current = deviceId
            if (confirmedRef.current !== key) {
              confirmedRef.current = key
              startedCb.current()
            }
            return
          }
          await new Promise((r) => setTimeout(r, 50))
        } while (Date.now() < deadline)

        if (liveKeyRef.current === key && confirmedRef.current !== key) {
          problemCb.current(playbackIssue('no-audio', { trackId: track.id }))
        }
      })()
    }

    // Every state broadcast carries a fresh clip object; the stamp says
    // whether anything about playback actually changed.
    const stamp = `${roundKey}|${deviceId}|${clip.since}|${clip.elapsedMs}`

    if (startedRef.current !== roundKey) {
      startedRef.current = roundKey
      actedRef.current = stamp
      soundingRef.current = true
      start(0)
    } else if (clip.elapsedMs > 0 && actedRef.current !== stamp) {
      /*
       * Only a genuine resume moves the audio. Anything else re-running this
       * effect — the server re-stamping the clock the moment sound starts, or
       * a broadcast for a phone reconnecting — must leave it alone, or the room
       * hears the opening twice and the resumed song skips on every join.
       */
      actedRef.current = stamp
      soundingRef.current = true
      const elapsed = elapsedFrom(clip, serverNow())
      if (confirmedRef.current === roundKey && confirmedDeviceRef.current === deviceId) {
        // Sound played on this very device, so the track is loaded: resume it.
        void resume(deviceId, elapsed).then((result) => {
          if (!result.ok && liveKeyRef.current === key) {
            problemCb.current(
              playbackIssue('play-rejected', { reason: result.reason, status: result.status, trackId: track.id }),
            )
          }
        })
      } else {
        // This take never made a sound, or the device has changed since it did.
        // A bare resume would play whatever the device last had loaded — usually
        // the previous round's song — so load this track at the right spot.
        start(elapsed)
      }
    }

    // Stop on the rung's limit. The server is authoritative, but this device is
    // the one that has to physically go quiet.
    const finish = () => {
      if (endedRef.current) return
      endedRef.current = true
      soundingRef.current = false
      void pausePlayback(deviceId)
      endedCb.current()
    }
    const watch = () => {
      if (cancelled) return
      if (elapsedFrom(clip, serverNow()) >= clip.limitMs) {
        finish()
        return
      }
      frame = requestAnimationFrame(watch)
    }
    frame = requestAnimationFrame(watch)
    // Animation frames stop in a background tab or on a locked phone; a timer
    // still fires, throttled. Without it the whole song played on while the
    // room's buzzers stayed open.
    const remaining = clip.limitMs - elapsedFrom(clip, serverNow())
    const timer = setTimeout(() => {
      if (!cancelled) finish()
    }, Math.max(0, remaining) + 250)

    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [deviceId, track, clip, roundKey, serverNow, getPlaybackState, startedAfter, holdAudio])
}
