'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClientMessage, RoomView, ServerMessage } from '@/game/types'
import { ROOM_CLOSE } from '@/game/rules'

const IDENTITY_KEY = 'intros:identity'

export interface Identity {
  playerId: string | null
  name: string
}

export function readIdentity(): Identity {
  if (typeof window === 'undefined') return { playerId: null, name: '' }
  try {
    const raw = window.localStorage.getItem(IDENTITY_KEY)
    if (!raw) return { playerId: null, name: '' }
    const parsed = JSON.parse(raw) as Partial<Identity>
    return { playerId: parsed.playerId ?? null, name: parsed.name ?? '' }
  } catch {
    return { playerId: null, name: '' }
  }
}

export function writeIdentity(identity: Identity) {
  try {
    window.localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity))
  } catch {
    /* private mode, or storage disabled — the session still works, it just won't resume */
  }
}

/**
 * A seat's credential, kept per room. Ids are public — every view lists them —
 * so resuming a seat needs the secret the server handed this device. Scoping by
 * room also stops one game's seat overwriting another's.
 */
interface Seat {
  playerId: string
  secret: string
}

const seatKey = (code: string) => `intros:seat:${code}`

/**
 * The seat as this tab knows it, whatever storage allows. With storage blocked,
 * reading it back used to come up empty on every reconnect: each wifi blip
 * made a fresh zero-point seat, and a host lost the room for good.
 */
const seatsInMemory = new Map<string, Seat>()

function readSeat(code: string): Seat | null {
  try {
    const raw = window.localStorage.getItem(seatKey(code))
    const seat = raw ? (JSON.parse(raw) as Partial<Seat>) : null
    if (seat?.playerId && seat.secret) return { playerId: seat.playerId, secret: seat.secret }
  } catch {
    /* storage disabled: fall back to this tab's own copy */
  }
  return seatsInMemory.get(code) ?? null
}

function writeSeat(code: string, seat: Seat) {
  seatsInMemory.set(code, seat)
  try {
    window.localStorage.setItem(seatKey(code), JSON.stringify(seat))
  } catch {
    /* storage disabled: the copy in memory keeps the seat until the tab closes */
  }
}

/** `closed`: the room said not to come back — removed, expired, full, no such room, or the name is taken. */
export type Status = 'connecting' | 'live' | 'lost' | 'closed'

/**
 * Messages the page sends by itself rather than from a tap. One sent while the
 * socket is down is held and sent on reconnect, latest of each kind: a dropped
 * setQueue left the room on "Queueing up" for good, and a dropped clipEnded
 * left everyone's buzzer armed at 0.0. Taps are never held — a "Got it" landing
 * ten seconds late could score the wrong song — so the host's controls go dead
 * instead while the socket is down.
 */
const HELD_WHILE_DOWN: ReadonlySet<ClientMessage['t']> = new Set(['setQueue', 'queueFailed', 'clipEnded', 'clipStarted'])

interface Options {
  code: string
  name: string
  asHost: boolean
  /** Fires when anyone buzzes, for the flash and the noise. */
  onBuzz?: (name: string, playerId: string) => void
  enabled?: boolean
  /**
   * Whether `name` is something this person typed, to remember for next time.
   * The host page falls back to "Host" when there is no name, and saving that
   * joined them to a later game as "Host", with no way to rename.
   */
  rememberName?: boolean
}

export function useRoom({ code, name, asHost, onBuzz, enabled = true, rememberName = true }: Options) {
  const [view, setView] = useState<RoomView | null>(null)
  const [status, setStatus] = useState<Status>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)

  const socketRef = useRef<WebSocket | null>(null)
  const offsetRef = useRef(0)
  const samplesRef = useRef<number[]>([])
  const buzzRef = useRef(onBuzz)
  const nameRef = useRef(name)
  const rememberRef = useRef(rememberName)
  const retryRef = useRef(0)
  const closedRef = useRef(false)
  const heldRef = useRef(new Map<ClientMessage['t'], ClientMessage>())

  buzzRef.current = onBuzz
  nameRef.current = name
  rememberRef.current = rememberName

  const send = useCallback((msg: ClientMessage) => {
    const ws = socketRef.current
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
    else if (HELD_WHILE_DOWN.has(msg.t)) heldRef.current.set(msg.t, msg)
  }, [])

  /** Server clock estimate, so every device places the clip at the same point. */
  const serverNow = useCallback(() => Date.now() + offsetRef.current, [])

  useEffect(() => {
    if (!enabled || !code) return
    closedRef.current = false
    setError(null)
    setErrorCode(null)
    let ws: WebSocket | null = null
    let pingTimer: ReturnType<typeof setTimeout> | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let pongTimer: ReturnType<typeof setTimeout> | undefined

    const connect = () => {
      if (closedRef.current) return
      clearTimeout(retryTimer)
      setStatus((s) => (s === 'live' ? s : 'connecting'))

      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${scheme}://${window.location.host}/ws/${code}`)
      socketRef.current = ws

      ws.onopen = () => {
        retryRef.current = 0
        setStatus('live')
        const identity = readIdentity()
        const seat = readSeat(code)
        send({
          t: 'hello',
          playerId: seat?.playerId ?? null,
          secret: seat?.secret ?? null,
          name: nameRef.current || identity.name,
          asHost,
        })
        // The room handles a socket's messages in order, so anything held
        // while it was down lands after the hello has seated it.
        for (const held of heldRef.current.values()) send(held)
        heldRef.current.clear()
        // Burst on connect so the clock offset converges within a second — a
        // three-second clue cannot wait 7s for a good estimate — then drop to a
        // slow keepalive. Every ping is a billable request that wakes the room
        // from hibernation, so a steady drum would be pure waste once synced.
        const ping = () => {
          send({ t: 'ping', sent: Date.now() })
          // A socket can die without closing — wifi to cellular, a phone
          // asleep — and then look live forever. No answer means it is gone.
          clearTimeout(pongTimer)
          pongTimer = setTimeout(() => socketRef.current?.close(), 10_000)
        }
        ping()
        let sent = 1
        const schedule = () => {
          const converged = sent >= 5
          pingTimer = setTimeout(() => {
            ping()
            sent += 1
            schedule()
          }, converged ? 30_000 : 200)
        }
        schedule()
      }

      ws.onmessage = (event) => {
        let msg: ServerMessage
        try {
          msg = JSON.parse(event.data as string)
        } catch {
          return
        }

        switch (msg.t) {
          case 'state':
            setView(msg.view)
            break
          case 'identity':
            writeSeat(code, { playerId: msg.playerId, secret: msg.secret })
            writeIdentity({ playerId: msg.playerId, name: rememberRef.current ? nameRef.current : readIdentity().name })
            break
          case 'pong': {
            clearTimeout(pongTimer)
            // Offset from a round trip, smoothed by median to shrug off one bad sample.
            const rtt = Date.now() - msg.sent
            const offset = msg.now - (msg.sent + rtt / 2)
            const samples = [...samplesRef.current, offset].slice(-7)
            samplesRef.current = samples
            offsetRef.current = [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]
            break
          }
          case 'buzz':
            buzzRef.current?.(msg.name, msg.playerId)
            break
          case 'error':
            setError(msg.message)
            setErrorCode(msg.code ?? null)
            break
        }
      }

      ws.onclose = (event) => {
        clearTimeout(pingTimer)
        clearTimeout(pongTimer)
        if (closedRef.current) return
        // The room said not to come back — removed, expired, full, no such
        // room, or the name is taken. The reason arrived as an error frame
        // just before the close, and the page shows it instead of a spinner.
        if (Object.values(ROOM_CLOSE).includes(event.code as (typeof ROOM_CLOSE)[keyof typeof ROOM_CLOSE])) {
          closedRef.current = true
          setStatus('closed')
          return
        }
        setStatus('lost')
        // Back off, but stay twitchy enough that a phone waking up rejoins fast.
        const wait = Math.min(500 * 2 ** retryRef.current++, 8_000)
        retryTimer = setTimeout(connect, wait)
      }

      ws.onerror = () => ws?.close()
    }

    /*
     * A phone that slept, or swapped wifi for cellular, comes back holding a
     * socket that may be dead without knowing it, or sitting out a backoff of
     * up to eight seconds. Buzzes in that window went nowhere. Coming back to
     * the page reconnects at once, or proves the socket alive within seconds.
     */
    const wake = () => {
      if (document.visibilityState !== 'visible' || closedRef.current) return
      const current = socketRef.current
      if (current?.readyState === WebSocket.OPEN) {
        send({ t: 'ping', sent: Date.now() })
        clearTimeout(pongTimer)
        pongTimer = setTimeout(() => socketRef.current?.close(), 4_000)
      } else if (current?.readyState !== WebSocket.CONNECTING) {
        retryRef.current = 0
        connect()
      }
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)

    connect()

    return () => {
      closedRef.current = true
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      clearTimeout(pingTimer)
      clearTimeout(pongTimer)
      clearTimeout(retryTimer)
      ws?.close()
      socketRef.current = null
    }
  }, [code, asHost, enabled, send])

  return { view, status, error, errorCode, send, serverNow }
}
