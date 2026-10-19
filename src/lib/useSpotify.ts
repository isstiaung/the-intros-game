'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getMe,
  getToken,
  isLinked,
  NOT_REGISTERED,
  onExpired,
  pausePlayback,
  playTrack,
  resume,
  type SpotifyUser,
} from '@/lib/spotify'
import { elapsedFrom } from '@/lib/useClip'
import type { ClipState, Track } from '@/game/types'

const SDK_SRC = 'https://sdk.scdn.co/spotify-player.js'

const PLAYER_GONE = 'Spotify’s player didn’t come back. Try again to reconnect it.'
const PLAYER_STUCK = 'Spotify’s player didn’t start. Try again, or reload the page.'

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
  /** Pauses in this page, without a trip to Spotify's servers. */
  pause?(): Promise<void>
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
    script.onerror = () => {
      // A failed load used to be kept, so Try again could only ever fail the
      // same way until the page was reloaded.
      sdkPromise = null
      script.remove()
      reject(new Error('Could not load the Spotify player.'))
    }
    document.body.appendChild(script)
  })
  return sdkPromise
}

/** A promise that gives up after `ms`. A call into the SDK that never settles must not hold a stop up. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * Whether this is a phone or tablet browser, where the Web Playback SDK does
 * not run. Spotify supports it in desktop browsers only, and on a phone it
 * fails in ways that say nothing useful — an initialisation error, or a device
 * that registers and never makes a sound — so the host is told up front.
 *
 * iPadOS asks for desktop sites and calls itself a Mac; a touchscreen gives it
 * away, since no Mac has one. Windows touch laptops say Windows, and pass.
 */
export function playbackUnsupported(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } }
  if (nav.userAgentData?.mobile) return true
  const ua = nav.userAgent
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)
}

export type PlayerState =
  | 'idle'
  | 'connecting'
  | 'ready'
  | 'no-premium'
  | 'not-registered'
  /** Spotify couldn't be reached. The link is kept, and the connection retried. */
  | 'unreachable'
  /** Spotify ended the link, so the host has to log in again. */
  | 'expired'
  /** A phone or tablet browser, where Spotify's player doesn't run. */
  | 'unsupported'
  | 'error'

/**
 * Every way a clip can end up silent — or, for a stop, not silent. Each used
 * to fail without a word while the room showed a clip running.
 */
export type PlaybackIssueKind =
  | 'play-rejected' // Spotify refused the play command outright
  | 'no-audio' // Spotify accepted it, and nothing came out
  | 'playback-error' // the SDK could not load or play the track
  | 'autoplay-blocked' // the browser would not let audio start
  | 'device-lost' // Spotify dropped this browser as a playback device
  | 'stop-failed' // a stop didn't take, and the song may still be playing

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
  /** Bumped by Try again, which starts the connection over and keeps the link. */
  const [attempt, setAttempt] = useState(0)
  const playerRef = useRef<SpotifyPlayer | null>(null)
  /** The device as of the last render, for a stop called from anywhere. */
  const deviceRef = useRef<string | null>(deviceId)
  deviceRef.current = deviceId
  /** When the SDK last reported this device starting to produce sound. */
  const lastStartRef = useRef(0)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const giveUpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Whether the device is registered and able to play right now. */
  const readyRef = useRef(false)

  useEffect(() => setLinked(isLinked()), [])

  // However the link ended — a refresh refused, a 401 straight after one — the
  // host hears it at once, and the device goes: nothing it is asked to play
  // could start, and a song left running could no longer be stopped remotely.
  useEffect(
    () =>
      onExpired(() => {
        readyRef.current = false
        clearTimeout(reconnectTimer.current)
        clearTimeout(giveUpTimer.current)
        playerRef.current?.disconnect()
        setDeviceId(null)
        setError(null)
        setState('expired')
      }),
    [],
  )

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
    /** Set while waiting out a backoff, so coming back online can cut it short. */
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let tokenTimer: ReturnType<typeof setTimeout> | undefined
    let failures = 0

    const begin = async () => {
      retryTimer = undefined
      let me: Awaited<ReturnType<typeof getMe>>
      try {
        me = await getMe()
      } catch {
        if (cancelled) return
        /*
         * No network, a 5xx, a rate limit. Spotify will be back and the link is
         * fine, so keep it and keep asking. This used to read as an expired
         * session, and the only button on offer wiped a perfectly good link.
         */
        setState('unreachable')
        setError(null)
        retryTimer = setTimeout(() => void begin(), Math.min(2000 * 2 ** failures++, 30_000))
        return
      }
      if (cancelled) return
      if (me === NOT_REGISTERED) {
        setState('not-registered')
        return
      }
      if (!me) {
        setState('expired')
        return
      }
      setUser(me)

      if (me.product !== 'premium') {
        setState('no-premium')
        return
      }
      // After the account checks: a host on a phone still needs to hear that
      // Premium is missing, and the catalogue works there even if playback won't.
      if (playbackUnsupported()) {
        setState('unsupported')
        return
      }

      setState('connecting')
      try {
        await loadSdk()
        if (cancelled || !window.Spotify) return

        const player = new window.Spotify.Player({
          name: 'The Intros Game',
          getOAuthToken: (cb) => {
            // The SDK waits on this callback and doesn't ask twice, so a refresh
            // that can't reach Spotify is tried until it can. Never calling back
            // left the player waiting forever in silence.
            let wait = 1000
            const ask = () => {
              getToken().then(
                (token) => {
                  if (cancelled) return
                  if (token) return cb(token)
                  setState('expired')
                },
                () => {
                  if (cancelled) return
                  // A working device keeps its current token a while yet; only
                  // one still coming up has to say what it is waiting for.
                  setState((s) => (s === 'ready' ? s : 'unreachable'))
                  tokenTimer = setTimeout(ask, wait)
                  wait = Math.min(wait * 2, 30_000)
                },
              )
            }
            ask()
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
          setError(null)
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
        player.addListener('authentication_error', fatal('Spotify rejected the session. Try again, or link it again.'))
        player.addListener('account_error', fatal('That account cannot stream. Spotify Premium is required.'))

        // Announced by the SDK but never listened for, until now. They leave the
        // player usable, so they are reported rather than ending the session.
        player.addListener('playback_error', ((payload: { message?: string }) => {
          if (!cancelled) setProblem(playbackIssue('playback-error', { reason: payload?.message ?? null }))
        }) as never)
        player.addListener('autoplay_failed', (() => {
          if (!cancelled) setProblem(playbackIssue('autoplay-blocked'))
        }) as never)

        // connect() resolving false, or resolving true and `ready` never coming,
        // used to leave the host on "Waking the player…" for good.
        const connected = await player.connect()
        if (cancelled) return
        if (!connected) {
          setState('error')
          setError(PLAYER_STUCK)
          return
        }
        giveUpTimer.current = setTimeout(() => {
          if (cancelled || readyRef.current) return
          setState('error')
          setError(PLAYER_STUCK)
        }, 20_000)
      } catch (err) {
        if (!cancelled) {
          setState('error')
          setError((err as Error).message)
        }
      }
    }
    void begin()

    // Back online is the moment to try again, not whenever the backoff fires.
    const online = () => {
      if (!retryTimer) return
      clearTimeout(retryTimer)
      void begin()
    }
    window.addEventListener('online', online)

    return () => {
      cancelled = true
      readyRef.current = false
      window.removeEventListener('online', online)
      clearTimeout(retryTimer)
      clearTimeout(tokenTimer)
      clearTimeout(reconnectTimer.current)
      clearTimeout(giveUpTimer.current)
      playerRef.current?.disconnect()
      playerRef.current = null
    }
  }, [enabled, linked, reconnect, attempt])

  const refresh = useCallback(() => setLinked(isLinked()), [])

  /**
   * Try again: the whole connection from the top — account, SDK, device —
   * without touching the link. Error panels used to offer only "Link Spotify
   * again", which threw away tokens that were fine.
   */
  const retry = useCallback(() => {
    // The player is torn down and built again, so its device goes with it.
    readyRef.current = false
    setDeviceId(null)
    setError(null)
    setState('idle')
    setLinked(isLinked())
    setAttempt((n) => n + 1)
  }, [])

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

  /**
   * Silences this device, and says whether it worked.
   *
   * The SDK's own pause comes first: it acts in this page, with no round trip,
   * so the room goes quiet the moment the host taps rather than a network hop
   * later. The Web API's pause still goes out behind it, unawaited. A play
   * Spotify has accepted can still be on its way to the player, and a local
   * pause can't overtake what hasn't arrived; on Spotify's side the API's
   * pause queues up behind it.
   *
   * Without the SDK's pause, or if it fails, the Web API's is the stop, and it
   * gets one more go. Resolves false only if the sound may still be playing.
   */
  const stop = useCallback(async (): Promise<boolean> => {
    const player = playerRef.current
    // No player on this page, so nothing of ours is making a sound.
    if (!player) return true
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 300))
      const device = deviceRef.current
      if (player.pause) {
        try {
          await within(player.pause(), 1000)
          if (device) void pausePlayback(device)
          return true
        } catch {
          /* the Web API, then */
        }
      }
      if (device && (await pausePlayback(device)).ok) return true
    }
    // Pausing what is already paused is refused like anything else, so ask
    // the player what it is doing before calling the stop a failure.
    try {
      const now = await within(player.getCurrentState(), 1000)
      return !now || now.paused
    } catch {
      return false
    }
  }, [])

  return {
    linked,
    user,
    state,
    deviceId,
    error,
    refresh,
    retry,
    getPlaybackState,
    startedAfter,
    activate,
    stop,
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
  /** The take that ran out, as its roundKey: the report can cross a newer take on the wire. */
  onEnded: (key: string) => void
  /** Spotify's own playback state, for timing the clip against real audio. */
  getPlaybackState: () => Promise<{ paused: boolean; position: number } | null>
  /** Whether the SDK has reported sound since the given moment. */
  startedAfter: (t: number) => boolean
  /**
   * Fires the moment sound actually starts, so the countdown can be re-stamped.
   * Carries the roundKey of the take that started, which may no longer be the
   * current one by the time the report reaches the room.
   */
  onStarted: (key: string) => void
  /** Spotify refused the play, accepted it and nothing came out, or a stop didn't take. */
  onProblem: (issue: PlaybackIssue) => void
  /**
   * Silences the device and says whether that worked: useSpotify's `stop`,
   * which acts in the page without waiting on the network. Without it, the
   * Web API's pause.
   */
  stop?: () => Promise<boolean>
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
  stop,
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
  /** Plays sent so far, so a stop that failed can tell whether a newer play has replaced its sound. */
  const playsRef = useRef(0)
  const holdRef = useRef(holdAudio)
  holdRef.current = holdAudio
  const endedCb = useRef(onEnded)
  const startedCb = useRef(onStarted)
  const problemCb = useRef(onProblem)
  const stopCb = useRef(stop)
  endedCb.current = onEnded
  startedCb.current = onStarted
  problemCb.current = onProblem
  stopCb.current = stop

  /**
   * Silences the device. A stop that may not have taken is the host's to know
   * about, since a song running on under the next screen gives the answer
   * away — unless a play has gone out since, or the host is now playing the
   * song to the room, and the sound is wanted again anyway.
   */
  const halt = useCallback((device: string, trackId: string | null) => {
    soundingRef.current = false
    const plays = playsRef.current
    const stopping = stopCb.current ? stopCb.current() : pausePlayback(device).then((r) => r.ok)
    void stopping
      .catch(() => false)
      .then((quiet) => {
        if (quiet || playsRef.current !== plays || holdRef.current) return
        // It may still be sounding, so the next stop must not skip it.
        soundingRef.current = true
        problemCb.current(playbackIssue('stop-failed', { trackId }))
      })
  }, [])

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
      if (soundingRef.current && !holdAudio) halt(deviceId, track?.id ?? null)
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
      playsRef.current++
      soundingRef.current = true
      void (async () => {
        const sentAt = Date.now()
        const result = await playTrack(deviceId, track.uri, positionMs)
        /*
         * The clip can stop while the request is in flight: a buzz, a pause,
         * Again, or a short rung running out. The stop was sent before this
         * play landed, so nothing is holding the song back and it would run on
         * under the next screen, giving the answer away. Stop it now. A newer
         * take that is playing sends its own play, which wins.
         */
        if (result.ok && statusRef.current !== 'playing' && !holdRef.current) halt(deviceId, track.id)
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
              // This take's own key: the room drops a report about a take it
              // has already moved past.
              startedCb.current(key)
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
      /*
       * The first thing this page does with a take. Usually that is a fresh
       * start from the top, but after a reload the clock may already be part
       * way in — paused at 1.2s and played again, or still playing — and the
       * audio has to meet it there. Starting from 0 played the opening while
       * the countdown carried on from 1.2s. A take waiting for its first note
       * is the one case that is genuinely at the top.
       */
      const at = clip.starting ? 0 : elapsedFrom(clip, serverNow())
      if (at < clip.limitMs) start(at)
    } else if (clip.starting && actedRef.current !== stamp) {
      // Played from the top again after a pause that came before any sound:
      // the clock never moved, so this is a fresh start rather than a resume.
      actedRef.current = stamp
      start(0)
    } else if (clip.elapsedMs > 0 && actedRef.current !== stamp) {
      /*
       * Only a genuine resume moves the audio. Anything else re-running this
       * effect — the server re-stamping the clock the moment sound starts, or
       * a broadcast for a phone reconnecting — must leave it alone, or the room
       * hears the opening twice and the resumed song skips on every join.
       */
      actedRef.current = stamp
      const elapsed = elapsedFrom(clip, serverNow())
      if (confirmedRef.current === roundKey && confirmedDeviceRef.current === deviceId) {
        // Sound played on this very device, so the track is loaded: resume it.
        playsRef.current++
        soundingRef.current = true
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

    if (clip.starting) {
      // The clock is held until sound starts, so there is no limit to watch
      // yet. If sound already started and the room still hasn't heard — the
      // report went out while the socket was down — say it again.
      if (confirmedRef.current === roundKey) startedCb.current(roundKey)
      return
    }

    // Stop on the rung's limit. The server is authoritative, but this device is
    // the one that has to physically go quiet.
    const finish = () => {
      if (endedRef.current) return
      endedRef.current = true
      halt(deviceId, track.id)
      endedCb.current(key)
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
  }, [deviceId, track, clip, roundKey, serverNow, getPlaybackState, startedAfter, holdAudio, halt])
}
