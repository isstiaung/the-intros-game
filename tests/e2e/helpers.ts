import { readFileSync } from 'node:fs'
import type { BrowserContext, Page } from '@playwright/test'
import type { ClientMessage, RoomView, ServerMessage, Track } from '../../src/game/types'

export const BASE = 'http://127.0.0.1:8799'
const WS_BASE = BASE.replace(/^http/, 'ws')
const WORKER_LOG = 'test-logs/worker.log'

declare global {
  interface Window {
    /** Controls for the Spotify SDK stand-in. See SDK_STUB. */
    __sdk: {
      playing: boolean
      activations: number
      connects: number
      disconnects: number
      L: Record<string, (payload?: unknown) => void>
    }
  }
}

/** Polls rather than sleeping, so specs run as fast as the room allows. */
export async function until(check: () => boolean, what = 'condition', timeout = 8000): Promise<void> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

export async function createRoom(): Promise<string> {
  // Opening rooms is budgeted per address, and the whole suite would blow
  // thirty a minute from one. Each room is opened from its own made-up
  // address; the Worker only ever sees this header from Cloudflare in
  // production, where it cannot be spoofed.
  const from = `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`
  const res = await fetch(`${BASE}/api/room`, { method: 'POST', headers: { 'cf-connecting-ip': from } })
  if (!res.ok) throw new Error(`room creation failed with ${res.status}`)
  return ((await res.json()) as { code: string }).code
}

/* ---------------- a player's socket ---------------- */

export interface Client {
  id: string
  secret: string
  isHost: boolean
  view: RoomView
  /** Every frame this socket received, for checking what leaked to whom. */
  frames: string[]
  buzzes: string[]
  pongs: number[]
  send(message: ClientMessage): void
  /** For hostile or malformed input the protocol's own types would refuse. */
  sendRaw(value: unknown): void
  close(): void
}

interface ConnectOptions {
  name: string
  asHost?: boolean
  playerId?: string | null
  secret?: string | null
}

const helloFrom = (options: ConnectOptions): ClientMessage => ({
  t: 'hello',
  playerId: options.playerId ?? null,
  secret: options.secret ?? null,
  name: options.name,
  asHost: Boolean(options.asHost),
})

export function connect(code: string, options: ConnectOptions): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws/${code}`)
    const client = {
      frames: [] as string[],
      buzzes: [] as string[],
      pongs: [] as number[],
      send: (message: ClientMessage) => ws.send(JSON.stringify(message)),
      sendRaw: (value: unknown) => ws.send(JSON.stringify(value)),
      close: () => ws.close(),
    } as unknown as Client

    let settled = false
    const timer = setTimeout(() => {
      if (!settled) reject(new Error(`${options.name} never received the room`))
    }, 10_000)

    ws.addEventListener('open', () => client.send(helloFrom(options)))
    const fail = (reason: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      ws.close()
      reject(new Error(reason))
    }
    ws.addEventListener('error', () => fail(`socket error for ${options.name}`))
    ws.addEventListener('message', (event) => {
      const frame = String(event.data)
      client.frames.push(frame)
      const message = JSON.parse(frame) as ServerMessage
      if (message.t === 'identity') {
        client.id = message.playerId
        client.secret = message.secret
        client.isHost = message.isHost
      } else if (message.t === 'buzz') {
        client.buzzes.push(message.name)
      } else if (message.t === 'pong') {
        client.pongs.push(message.sent)
      } else if (message.t === 'error' && !settled) {
        // The room turned the hello down — full, not open, expired.
        fail(message.message)
      } else if (message.t === 'state') {
        client.view = message.view
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(client)
        }
      }
    })
  })
}

export interface Refusal {
  message: string
  code?: string
  /** The close code that followed, which tells the client whether to come back. */
  close: number
}

/** A hello the room turns down: the reason it gave, and how it closed the socket. */
export function refused(code: string, options: ConnectOptions): Promise<Refusal> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws/${code}`)
    let error: Omit<Refusal, 'close'> | null = null
    const timer = setTimeout(() => reject(new Error(`${options.name} was never turned away`)), 10_000)
    ws.addEventListener('open', () => ws.send(JSON.stringify(helloFrom(options))))
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage
      if (message.t === 'error') error = { message: message.message, code: message.code }
      if (message.t === 'state') {
        clearTimeout(timer)
        ws.close()
        reject(new Error(`${options.name} was let in`))
      }
    })
    ws.addEventListener('close', (event) => {
      clearTimeout(timer)
      if (error) resolve({ ...error, close: event.code })
      else reject(new Error(`${options.name} was closed on without a reason`))
    })
  })
}

/** How many room states this client has been pushed, to show a message cost nobody a broadcast. */
export const statesSeen = (client: Client) => client.frames.filter((f) => f.startsWith('{"t":"state"')).length

/**
 * Waits until the room has handled everything this client sent. The room
 * answers pings in order, so a pong proves every earlier message was seen —
 * which is how a spec can assert that a hostile message changed nothing.
 */
export async function sync(client: Client): Promise<void> {
  const sent = Date.now() + Math.random()
  client.send({ t: 'ping', sent })
  await until(() => client.pongs.includes(sent), 'the room to catch up')
}

/* ---------------- games ---------------- */

export const tracks = (n: number, make: (i: number) => Partial<Track> = () => ({})): Track[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    uri: `spotify:track:t${i}`,
    name: `Song ${i}`,
    artist: `Artist ${i}`,
    album: '',
    artwork: null,
    year: '1995',
    ...make(i),
  }))

/** Takes a fresh room from the lobby to round one, as the host's browser would. */
export async function startRound(host: Client, queue: Track[] = tracks(20)): Promise<void> {
  host.send({ t: 'nominateGenres', genreIds: ['britpop'] })
  host.send({ t: 'chooseGenre', option: { id: 'britpop', label: 'Britpop', emoji: '🇬🇧' } })
  host.send({ t: 'start' })
  await until(() => host.view.phase === 'loading', 'the queue to be requested')
  host.send({ t: 'setQueue', tracks: queue })
  await until(() => host.view.phase === 'round', 'round one')
}

/* ---------------- the Worker's log ---------------- */

export function workerLog(): string {
  try {
    return readFileSync(WORKER_LOG, 'utf8')
  } catch {
    return ''
  }
}

/** Playback diagnostics the Worker wrote for one room. */
export const playbackLines = (room: string): string[] =>
  workerLog()
    .split('\n')
    .filter((line) => line.includes('"at":"playback"') && line.includes(`"room":"${room}"`))

/* ---------------- Spotify, stood in ---------------- */

export interface FakeSpotify {
  /** Status for play commands: 204 plays, anything else refuses. */
  playStatus: number
  /** Milliseconds to hold each play command, to mimic a slow network. */
  playDelay: number
  /** The track each play asked for, or '(resume)' for a bare resume. */
  plays: string[]
  pauses: number
  /** Items returned for any playlist. */
  playlist: unknown[]
}

const SDK_STUB = `
  window.__sdk = { playing: false, activations: 0, connects: 0, disconnects: 0, L: {} };
  window.Spotify = { Player: function () {
    const S = window.__sdk, L = S.L;
    return {
      connect: async () => {
        S.connects++;
        const id = 'device-' + S.connects;
        setTimeout(() => L.ready && L.ready({ device_id: id }), 30);
        return true;
      },
      disconnect () { S.disconnects++ },
      addListener (event, cb) { L[event] = cb },
      getCurrentState: async () => ({ paused: !S.playing, position: 0 }),
      activateElement: async () => { S.activations++ },
    };
  } };
  window.onSpotifyWebPlaybackSDKReady && window.onSpotifyWebPlaybackSDKReady();
`

/** Replaces Spotify's API and playback SDK with a stand-in each spec can steer. */
export async function fakeSpotify(context: BrowserContext): Promise<FakeSpotify> {
  const api: FakeSpotify = { playStatus: 204, playDelay: 0, plays: [], pauses: 0, playlist: [] }

  await context.route('https://api.spotify.com/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^\/v1/, '')
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === '/me') return json(200, { id: 'host', display_name: 'Host', product: 'premium', country: 'IN' })
    if (path.startsWith('/playlists/')) return json(200, { items: api.playlist })
    if (path === '/me/player/play') {
      const body = request.postData()
      api.plays.push(body ? ((JSON.parse(body) as { uris?: string[] }).uris?.[0] ?? '(no track)') : '(resume)')
      if (api.playDelay) await new Promise((r) => setTimeout(r, api.playDelay))
      if (api.playStatus === 204) return route.fulfill({ status: 204, body: '' })
      return json(api.playStatus, { error: { status: api.playStatus, message: 'Refused', reason: 'UNKNOWN' } })
    }
    if (path === '/me/player/pause') {
      api.pauses++
      return route.fulfill({ status: 204, body: '' })
    }
    return route.fulfill({ status: 204, body: '' })
  })

  await context.route('https://sdk.scdn.co/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: SDK_STUB }),
  )
  return api
}

/** Opens the host screen in a browser holding the host's seat, with Spotify linked. */
export async function openHost(context: BrowserContext, code: string, host: Client): Promise<Page> {
  await context.addInitScript(
    ([room, id, secret]) => {
      localStorage.setItem('intros:identity', JSON.stringify({ playerId: id, name: 'Host' }))
      localStorage.setItem(`intros:seat:${room}`, JSON.stringify({ playerId: id, secret }))
      localStorage.setItem(
        'intros:spotify',
        JSON.stringify({
          accessToken: 'test',
          refreshToken: 'test',
          expiresAt: Date.now() + 3_600_000,
          linkedAt: Date.now(),
          lastUsedAt: Date.now(),
        }),
      )
    },
    [code, host.id, host.secret] as const,
  )
  const page = await context.newPage()
  await page.goto(`/host/${code}`)
  return page
}

/** The host's playback problem notice. Next.js adds its own role="alert", hence the class. */
export const notice = (page: Page) => page.locator('.notice[role="alert"]')
