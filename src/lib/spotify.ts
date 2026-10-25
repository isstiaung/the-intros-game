import type { Genre } from '@/game/genres'
import type { Track } from '@/game/types'
import { SPOTIFY_SCOPES } from '@/game/rules'

const AUTH = 'https://accounts.spotify.com/authorize'
const TOKEN = 'https://accounts.spotify.com/api/token'
const API = 'https://api.spotify.com/v1'

/**
 * Spotify tokens persist in localStorage, so linking survives new tabs and
 * restarts — you start a room per party, and re-authenticating every time was
 * unbearable.
 *
 * sessionStorage was tried and reverted: it is scoped per tab, so opening a new
 * one to start a room meant logging in again. The threat it guarded against is
 * thin here (no user-supplied HTML, no third-party scripts but Spotify's own
 * SDK), and the real case — hosting from someone else's laptop — is better
 * served by the Unlink button than by punishing every session.
 *
 * The link expires on disuse rather than on age: hosting every few weeks should
 * never cost a re-login, while a browser nobody touches again lets go by itself.
 */
const STORE = 'intros:spotify'

/** A link dies after this long untouched. Any use pushes it back. */
const INACTIVITY_MS = 180 * 24 * 60 * 60 * 1000

/** Don't rewrite storage on every read; an hour's resolution is plenty. */
const TOUCH_EVERY_MS = 60 * 60 * 1000
const VERIFIER = 'intros:spotify:verifier'
const RETURN_TO = 'intros:spotify:return'

/**
 * The client ID is handed down from the server at render time rather than
 * inlined at build time.
 *
 * NEXT_PUBLIC_* is baked into the bundle when Next compiles, so a value set as a
 * deployment variable never reaches the browser — and this one is needed after
 * hydration, when someone clicks Link Spotify. Reading it at runtime means the
 * ID can be changed from the dashboard without a rebuild. It is a public value;
 * PKCE means there is no secret to protect.
 */
let runtimeClientId: string | null = null

const CLIENT_ID_KEY = 'intros:spotify:clientId'

/** Spotify client IDs are 32 hex characters; catch paste slips before Spotify does. */
export const isClientId = (value: string) => /^[0-9a-f]{32}$/i.test(value.trim())

/**
 * Pulls a client ID out of whatever was pasted. The dashboard puts the ID in
 * the app page's address (`developer.spotify.com/dashboard/<id>`), so copying
 * the address bar is enough — nobody has to hunt for the field.
 */
export function findClientId(text: string): string | null {
  const hit = text.match(/[0-9a-f]{32}/i)
  return hit ? hit[0].toLowerCase() : null
}

/** Set from the server render, as the deployment's own default app. */
export function setClientId(id: string) {
  if (id) runtimeClientId = id
}

function storedClientId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(CLIENT_ID_KEY)
    return raw && isClientId(raw) ? raw : null
  } catch {
    return null
  }
}

/**
 * Whose Spotify app to authenticate against.
 *
 * A host's own app wins, so anyone can run a game on a shared deployment
 * without being added to its owner's five-account allowlist. Failing that, the
 * deployment's configured app, which is what a self-hoster sets.
 */
export function getClientId(): string {
  return storedClientId() ?? runtimeClientId ?? process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID ?? ''
}

export const usingOwnClientId = () => storedClientId() !== null

/**
 * Saves a host's own client ID. Tokens are minted by one app and rejected by
 * any other, so switching apps has to drop them or the next call fails
 * mysteriously with a 401.
 */
export function saveClientId(id: string): boolean {
  const trimmed = id.trim()
  if (!isClientId(trimmed)) return false
  try {
    if (storedClientId() !== trimmed) logout()
    localStorage.setItem(CLIENT_ID_KEY, trimmed)
    return true
  } catch {
    return false
  }
}

/** Back to the deployment's own app. */
export function clearClientId() {
  try {
    localStorage.removeItem(CLIENT_ID_KEY)
    logout()
  } catch {
    /* nothing to clear */
  }
}

interface StoredAuth {
  accessToken: string
  refreshToken: string
  /** Epoch ms. */
  expiresAt: number
  /** Epoch ms of the real login, kept for reference. */
  linkedAt: number
  /** Epoch ms the link was last used. The expiry measures from here. */
  lastUsedAt: number
}

export interface SpotifyUser {
  id: string
  name: string
  /** 'premium' or 'free'. Only Premium can drive the Web Playback SDK. */
  product: string
  country: string
}

/* ---------------- PKCE ---------------- */

function randomString(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => ('0' + b.toString(16)).slice(-2)).join('').slice(0, length)
}

const base64url = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64url(digest)
}

export const redirectUri = () => `${window.location.origin}/callback`

/**
 * Authorization Code with PKCE. A public client, so there is no secret to keep
 * anywhere — the client ID is all the browser needs.
 */
export async function beginLogin(returnTo: string) {
  const verifier = randomString(96)
  sessionStorage.setItem(VERIFIER, verifier)
  sessionStorage.setItem(RETURN_TO, returnTo)

  const params = new URLSearchParams({
    client_id: getClientId(),
    response_type: 'code',
    redirect_uri: redirectUri(),
    scope: SPOTIFY_SCOPES,
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
  })
  window.location.href = `${AUTH}?${params}`
}

/** Completes the callback. Returns where the user was headed before login. */
export async function completeLogin(code: string): Promise<string> {
  const verifier = sessionStorage.getItem(VERIFIER)
  if (!verifier) throw new Error('Login session expired. Try again.')

  let res: Response
  try {
    res = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: getClientId(),
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri(),
        code_verifier: verifier,
      }),
    })
  } catch {
    // The browser's own "Failed to fetch" told the host nothing.
    throw new Error('Couldn’t reach Spotify to finish linking. Check the connection and try again.')
  }
  if (!res.ok) throw new Error('Spotify refused the login. Check the redirect URI.')

  const body = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number }
  store({
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: Date.now() + body.expires_in * 1000,
    linkedAt: Date.now(),
    lastUsedAt: Date.now(),
  })
  sessionStorage.removeItem(VERIFIER)
  return sessionStorage.getItem(RETURN_TO) ?? '/'
}

function store(auth: StoredAuth) {
  try {
    localStorage.setItem(STORE, JSON.stringify(auth))
  } catch {
    /* storage disabled; the session still works until reload */
  }
}

function read(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORE)
    if (!raw) return null
    const auth = JSON.parse(raw) as StoredAuth

    // Records written by earlier builds are treated as just-used rather than
    // logging everyone out on deploy.
    const linkedAt = auth.linkedAt ?? Date.now()
    const lastUsedAt = auth.lastUsedAt ?? linkedAt

    if (Date.now() - lastUsedAt > INACTIVITY_MS) {
      logout()
      return null
    }
    return { ...auth, linkedAt, lastUsedAt }
  } catch {
    return null
  }
}

export function logout() {
  try {
    localStorage.removeItem(STORE)
    // Clear the sessionStorage key a previous build wrote to.
    sessionStorage.removeItem(STORE)
  } catch {
    /* nothing to clear */
  }
}

export const isLinked = () => read() !== null

/**
 * Why Spotify couldn't be used. Only 'expired' means the link is gone and the
 * host has to log in again. 'unreachable' — no network, a 5xx, a rate limit
 * that outlasted its retries — passes, and the link is kept for when it does.
 * Both used to come back as null and read as an expired session, and the one
 * button on offer wiped a perfectly good link.
 */
export class SpotifyError extends Error {
  readonly kind: 'expired' | 'unreachable'
  /** The HTTP status behind it; 0 when nothing came back at all. */
  readonly status: number

  constructor(kind: 'expired' | 'unreachable', status = 0) {
    super(kind === 'expired' ? 'Spotify ended the session.' : 'Couldn’t reach Spotify.')
    this.kind = kind
    this.status = status
  }
}

const expiryListeners = new Set<() => void>()

/**
 * Hears about a link Spotify has ended, wherever that was noticed — a search,
 * a play, the SDK asking for a token — so the host is told straight away
 * rather than by whatever fails next.
 */
export function onExpired(listener: () => void): () => void {
  expiryListeners.add(listener)
  return () => {
    expiryListeners.delete(listener)
  }
}

function expire() {
  logout()
  for (const listener of expiryListeners) listener()
}

/**
 * A valid access token, refreshed if it is close to expiring. Null when there
 * is no link or Spotify has ended it. Throws SpotifyError('unreachable') when a
 * refresh was due and Spotify couldn't be reached: that link is still good.
 *
 * `rejected` is a token Spotify has just answered 401 to. Whatever its stated
 * expiry it needs replacing, unless something else has replaced it already.
 */
export async function getToken(rejected?: string): Promise<string | null> {
  const auth = read()
  if (!auth) return null

  // Using the link keeps it alive.
  if (Date.now() - auth.lastUsedAt > TOUCH_EVERY_MS) {
    store({ ...auth, lastUsedAt: Date.now() })
  }

  if (auth.accessToken !== rejected && Date.now() < auth.expiresAt - 60_000) return auth.accessToken

  // One refresh at a time. Spotify rotates the refresh token, so five parallel
  // searches each refreshing at the hour mark left four holding a dead token —
  // and logging the host out mid-game.
  refreshing ??= refresh(auth).finally(() => {
    refreshing = null
  })
  return refreshing
}

let refreshing: Promise<string | null> | null = null

/** How long a refused refresh waits for another tab's new tokens to land. */
const HANDOVER_MS = 500

async function refresh(auth: StoredAuth): Promise<string | null> {
  let res: Response
  try {
    res = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: getClientId(),
        grant_type: 'refresh_token',
        refresh_token: auth.refreshToken,
      }),
    })
  } catch {
    // No network is not a dead link. Keep it, and say which it was.
    throw new SpotifyError('unreachable')
  }

  if (res.status === 400 || res.status === 401) {
    /*
     * Usually invalid_grant: this refresh token is spent. The lock above is per
     * tab while the tokens are shared, so a second tab refreshing at the same
     * moment can spend it first — and then the link is fine, and its new
     * tokens are in storage or about to be. Take those rather than logging
     * every tab out.
     */
    const rotated = await rotatedSince(auth)
    if (rotated) return rotated.accessToken
    expire()
    return null
  }
  // A 5xx or a rate limit is Spotify having a moment, not the link ending.
  if (!res.ok) throw new SpotifyError('unreachable', res.status)

  let body: { access_token: string; refresh_token?: string; expires_in: number }
  try {
    body = await res.json()
  } catch {
    throw new SpotifyError('unreachable', res.status)
  }
  const next: StoredAuth = {
    accessToken: body.access_token,
    // Spotify only sometimes rotates the refresh token.
    refreshToken: body.refresh_token ?? auth.refreshToken,
    expiresAt: Date.now() + body.expires_in * 1000,
    linkedAt: auth.linkedAt,
    lastUsedAt: Date.now(),
  }
  store(next)
  return next.accessToken
}

/**
 * Tokens another tab has stored since `auth` was read, if any. Its answer from
 * Spotify can arrive a moment after this tab's refusal, so an unchanged store
 * gets one short wait before the link is called dead.
 */
async function rotatedSince(auth: StoredAuth): Promise<StoredAuth | null> {
  for (let look = 0; look < 2; look++) {
    if (look) await new Promise((r) => setTimeout(r, HANDOVER_MS))
    const now = read()
    if (now && now.refreshToken !== auth.refreshToken) return now
  }
  return null
}

/* ---------------- API ---------------- */

/**
 * A Web API request with the host's token.
 *
 * An access token can die before its stated expiry, so a 401 gets a fresh
 * token and one more go; a 401 straight after that means the link itself is
 * gone. Resolves null for a link that is gone, and throws
 * SpotifyError('unreachable') when Spotify couldn't be asked at all.
 */
async function authorised(path: string, init: RequestInit = {}): Promise<Response | null> {
  let token = await getToken()
  for (let retried = false; token; retried = true) {
    let res: Response
    try {
      res = await fetch(`${API}${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } })
    } catch {
      throw new SpotifyError('unreachable')
    }
    if (res.status !== 401) return res
    if (retried) {
      expire()
      return null
    }
    token = await getToken(token)
  }
  return null
}

/** Spotify's Retry-After, in seconds, when it gave a usable one. */
function retryAfter(res: Response): number | null {
  const header = Number(res.headers.get('retry-after'))
  return Number.isFinite(header) && header > 0 ? header : null
}

/**
 * A catalogue call. Null when Spotify answered but had nothing usable, so a
 * queue builder making twenty of these carries on past one bad answer. Throws
 * a SpotifyError when the link is gone or Spotify couldn't be reached.
 *
 * `strict` also throws on a 5xx, or a rate limit that outlasts its retries:
 * for a search, whose empty answer would otherwise read as "nothing by that
 * name" when the truth was that nobody asked.
 */
async function call<T>(path: string, init: RequestInit = {}, strict = false): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    const res = await authorised(path, init)
    if (!res) throw new SpotifyError('expired')

    if (res.status === 429 && attempt < 3) {
      // Spotify says how long to wait; oblige, within reason. A dev-mode app can
      // be told to wait hours, and the room cannot sit on "Queueing up" for that.
      const wait = Math.min(retryAfter(res) ?? 1, 10)
      await new Promise((r) => setTimeout(r, (wait + 1) * 1000))
      continue
    }
    if (!res.ok) {
      if (strict && (res.status === 429 || res.status >= 500)) throw new SpotifyError('unreachable', res.status)
      return null
    }
    if (res.status === 204) return {} as T

    return (await res.json()) as T
  }
}

/** A development-mode app's answer to any account not on its allowlist. */
export const NOT_REGISTERED = 'not-registered' as const

/**
 * Who is linked. Null when the link is gone. Throws a SpotifyError when Spotify
 * couldn't say — no network, a 5xx, a rate limit — which is a reason to wait
 * and ask again, not to link again.
 */
export async function getMe(): Promise<SpotifyUser | typeof NOT_REGISTERED | null> {
  const res = await authorised('/me')
  if (!res) return null
  // The login itself goes through for an unlisted account; this is the first
  // call that refuses. Naming it tells the host they have no seat, instead of
  // sending them round and round through "link again".
  if (res.status === 403) return NOT_REGISTERED
  if (!res.ok) throw new SpotifyError('unreachable', res.status)
  const me = (await res.json()) as { id: string; display_name: string | null; product: string; country: string }
  return {
    id: me.id,
    name: me.display_name ?? 'You',
    product: me.product,
    country: me.country ?? 'US',
  }
}

interface SpotifyTrack {
  id: string
  uri: string
  name: string
  popularity?: number
  /** Set when a market is given: false for tracks licensed elsewhere. */
  is_playable?: boolean
  /** Files a user added from their own disk — the Web API cannot play them. */
  is_local?: boolean
  artists: { name: string }[]
  album: { name: string; release_date?: string; images: { url: string }[] }
}

const toTrack = (t: SpotifyTrack): Track => ({
  id: t.id,
  uri: t.uri,
  name: t.name,
  artist: t.artists.map((a) => a.name).join(', '),
  album: t.album?.name ?? '',
  artwork: t.album?.images?.[0]?.url ?? null,
  year: t.album?.release_date ? t.album.release_date.slice(0, 4) : null,
})

/**
 * A track this account can actually start.
 *
 * Queued songs that failed this used to reach the player and play nothing,
 * while the room showed a running clip. Three kinds slip into results: tracks
 * licensed only in other countries (Spotify keeps them in playlists and top
 * tracks, marked unplayable, when a market is given), local files people
 * dragged into their playlists, and podcast episodes.
 */
export const playable = (t: SpotifyTrack | null | undefined): t is SpotifyTrack =>
  Boolean(t?.id && t.uri?.startsWith('spotify:track:') && t.is_playable !== false && !t.is_local)

/**
 * Folds case, accents and punctuation so two spellings of one song match.
 * Letters of every script survive: keeping only a–z turned every Japanese,
 * Cyrillic or Devanagari title into "", so distinct songs collapsed into one
 * and a non-Latin act's credit matched anyone's. Only the accents that sit on
 * Latin-style letters are dropped; a Devanagari vowel sign or a kana voicing
 * mark is part of the word, and dropping it would merge different titles.
 */
export const norm = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Reissue noise that clutters the reveal card. It has to be set off from the
 * title — " - " with spaces, or a bracket — because a bare hyphen belongs to
 * the name: "-Mono" matched inside "Anti-Monotony" and left the card reading
 * "Anti". The keyword must also end as a word, or "(Monolith)" would go too.
 */
const VERSION_SUFFIX =
  /(?:\s+[-–—]\s+|\s*[([]\s*)(\d{4}\s*)?(\d+(st|nd|rd|th)\s+)?(digital\s+)?(remaster(ed)?|mono|stereo|album version|single version|radio edit|single edit|radio version|deluxe|expanded|anniversary|edition|bonus track)\b[^)\]]*[)\]]?\s*$/i

/** A title without its reissue noise, which can come stacked: " - Mono (2011 Remaster)". */
export function cleanTitle(name: string): string {
  let out = name
  for (let i = 0; i < 3; i++) {
    const next = out.replace(VERSION_SUFFIX, '').trim()
    if (next === out || !next) break
    out = next
  }
  return out || name
}

const clean = (track: Track): Track => ({ ...track, name: cleanTitle(track.name) })

/**
 * Billing a title carries besides the song's own name: "(feat. …)", "[feat …]",
 * " - feat …", "(with …)", and the '(From "…")' that film songs come with.
 * Each keyword has to end as a word, so "(Without You)" is left alone.
 */
const CREDIT = String.raw`\s*(?:[([]\s*(?:(?:feat|ft|featuring|with)\b\.?|from\s+["“”'‘’])[^)\]]*[)\]]|\s+[-–—]\s+(?:feat|ft|featuring)\b\.?[^()[\]]*)`
const CREDITS = new RegExp(CREDIT, 'gi')
const TRAILING_CREDITS = new RegExp(`(?:${CREDIT})+$`, 'i')

/** A title without the billing trailing off its end. */
export const withoutCredits = (title: string) => title.replace(TRAILING_CREDITS, '').trim() || title

/**
 * The act credited first. Track.artist joins every credit with ", ", so an act
 * with a comma in its name ("Tyler, The Creator") is cut short — but the same
 * way every time, which is all a key or a per-act cap needs.
 */
const leadArtist = (artist: string) => artist.split(', ')[0]

/**
 * The same song under two ids — the original cut and a compilation's — is one
 * answer, and one answer must not come up twice in a game. Releases of one
 * recording bill it differently: "(feat. …)" on one and not another, '(From
 * "…")' on the soundtrack's copy, a duet partner credited on only one. So the
 * key keeps the song's own name and the act credited first. It is only for
 * spotting repeats; the title on the card is untouched.
 */
export const songKey = (t: Pick<Track, 'name' | 'artist'>) =>
  `${norm(t.name.replace(CREDITS, '')) || norm(t.name)}|${norm(leadArtist(t.artist))}`

async function topTracksFor(artist: string, market: string): Promise<Track[]> {
  const found = await call<{ artists: { items: { id: string; name: string }[] } }>(
    `/search?${new URLSearchParams({ q: artist, type: 'artist', limit: '1', market })}`,
  )
  const id = found?.artists?.items?.[0]?.id
  if (!id) return []

  const top = await call<{ tracks: SpotifyTrack[] }>(`/artists/${id}/top-tracks?market=${market}`)
  return (top?.tracks ?? []).filter(playable).map(toTrack).map(clean)
}

async function trackByPhrase(phrase: string, market: string): Promise<Track | null> {
  const found = await call<{ tracks: { items: SpotifyTrack[] } }>(
    `/search?${new URLSearchParams({ q: phrase, type: 'track', limit: '5', market })}`,
  )
  const items = (found?.tracks?.items ?? []).filter(playable)
  if (!items.length) return null
  // Spotify orders by relevance; popularity breaks ties toward the famous cut.
  const best = [...items].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))[0]
  return clean(toTrack(best))
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const i = cursor++
        out[i] = await fn(items[i])
      }
    }),
  )
  return out
}

/**
 * Builds a round queue in the host's browser, using their own token. Nothing is
 * stored: the list lives in the room for one game and dies with it, which is
 * what Spotify's terms require.
 */
export async function buildQueue(genre: Genre, count: number, market: string): Promise<Track[]> {
  if (genre.kind === 'track') {
    const picked = shuffle(genre.tracks).slice(0, count + 6)
    const found = await mapLimit(picked, 5, (phrase) => trackByPhrase(phrase, market))

    // By song rather than id: two phrases can land on one song under two ids.
    const seen = new Set<string>()
    const out: Track[] = []
    for (const track of found) {
      if (!track || seen.has(songKey(track))) continue
      seen.add(songKey(track))
      out.push(track)
    }
    return shuffle(out).slice(0, count)
  }

  // Two per act keeps a round varied; a long game from a short seed list needs three.
  const perArtist = count > genre.seeds.length * 2 ? 3 : 2
  const picked = shuffle(genre.seeds).slice(0, Math.ceil(count / perArtist) + 3)
  const batches = await mapLimit(picked, 5, (a) => topTracksFor(a, market))

  const chosen: Track[] = []
  const seen = new Set<string>()
  // Round-robin by rank so every act contributes its best-known song first.
  for (let depth = 0; depth < 10 && chosen.length < count; depth++) {
    for (const pool of batches) {
      if (chosen.length >= count) break
      const track = pool[depth]
      if (!track || seen.has(songKey(track))) continue
      if (depth >= perArtist) continue
      seen.add(songKey(track))
      chosen.push(track)
    }
  }

  return shuffle(chosen).slice(0, count)
}

/* ---------------- browsing ---------------- */

export interface ArtistHit {
  id: string
  name: string
  image: string | null
  followers: number
}

/** Throws a SpotifyError when the search couldn't happen, so that never reads as "no acts by that name". */
export async function searchArtists(query: string, market: string): Promise<ArtistHit[]> {
  const found = await call<{
    artists: { items: { id: string; name: string; images?: { url: string }[]; followers?: { total?: number } }[] }
  }>(`/search?${new URLSearchParams({ q: query, type: 'artist', limit: '12', market })}`, {}, true)

  return (found?.artists?.items ?? [])
    .filter((a) => a?.id && a?.name)
    .map((a) => ({
      id: a.id,
      name: a.name,
      image: a.images?.[a.images.length - 1]?.url ?? null,
      followers: a.followers?.total ?? 0,
    }))
}

/**
 * A round from a single act. Top tracks alone only give ten, so the rest come
 * from their catalogue ranked by popularity — an artist round should still be
 * songs people might name, not deep cuts.
 */
export async function artistQueue(artistId: string, artistName: string, count: number, market: string): Promise<Track[]> {
  const [top, wider] = await Promise.all([
    call<{ tracks: SpotifyTrack[] }>(`/artists/${artistId}/top-tracks?market=${market}`),
    call<{ tracks: { items: SpotifyTrack[] } }>(
      // A quote inside the name ("Weird Al" Yankovic) would break the filter syntax.
      `/search?${new URLSearchParams({ q: `artist:"${artistName.replace(/"/g, '')}"`, type: 'track', limit: '50', market })}`,
    ),
  ])

  const seen = new Set<string>()
  const out: Track[] = []
  const push = (t: SpotifyTrack) => {
    if (!playable(t)) return
    // The search is loose; keep only tracks actually credited to this act.
    if (!t.artists?.some((a) => norm(a.name) === norm(artistName))) return
    const track = clean(toTrack(t))
    if (seen.has(songKey(track))) return
    seen.add(songKey(track))
    out.push(track)
  }

  for (const t of top?.tracks ?? []) push(t)
  for (const t of [...(wider?.tracks?.items ?? [])].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))) push(t)

  return out.slice(0, count)
}

/** A round from a decade, using Spotify's year filter. */
export async function decadeQueue(from: number, to: number, count: number, market: string): Promise<Track[]> {
  const found = await call<{ tracks: { items: SpotifyTrack[] } }>(
    `/search?${new URLSearchParams({ q: `year:${from}-${to}`, type: 'track', limit: '50', market })}`,
  )

  const ranked = [...(found?.tracks?.items ?? [])]
    .filter((t) => playable(t) && Boolean(t.name && t.artists?.length))
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .map(toTrack)
    .map(clean)

  const perArtist = 2
  const used = new Map<string, number>()
  const seen = new Set<string>()
  const out: Track[] = []
  for (const t of ranked) {
    if (out.length >= count) break
    if (seen.has(songKey(t))) continue
    // Capped by the lead act: "Drake" and "Drake, Rihanna" are one act twice.
    const act = norm(leadArtist(t.artist))
    const n = used.get(act) ?? 0
    if (n >= perArtist) continue
    seen.add(songKey(t))
    used.set(act, n + 1)
    out.push(t)
  }
  return shuffle(out)
}

/* ---------------- playlists ---------------- */

export interface PlaylistHit {
  id: string
  name: string
  owner: string
  tracks: number
  image: string | null
}

/**
 * Finds playlists to play a round from, so the room is not limited to the
 * curated genres. Spotify's own genre-seed and recommendation endpoints are
 * deprecated for new apps; playlists are how you reach "90s Bollywood" or
 * anything else somebody can name.
 */
export interface PlaylistPage {
  items: PlaylistHit[]
  /** How many Spotify says exist, so we know whether to offer more. */
  total: number
  /** The offset of the next page. Not items.length: thin playlists are filtered out. */
  next: number
}

/** Throws a SpotifyError when the search couldn't happen, as searchArtists does. */
export async function searchPlaylists(query: string, market: string, offset = 0): Promise<PlaylistPage> {
  const found = await call<{
    playlists: {
      total?: number
      items: ({ id: string; name: string; owner?: { display_name?: string }; tracks?: { total?: number }; images?: { url: string }[] } | null)[]
    }
  }>(`/search?${new URLSearchParams({ q: query, type: 'playlist', limit: '12', offset: String(offset), market })}`, {}, true)

  const raw = found?.playlists?.items ?? []
  const items = raw
    .filter((p): p is NonNullable<typeof p> => Boolean(p?.id && p?.name))
    .map((p) => ({
      id: p.id,
      name: p.name,
      owner: p.owner?.display_name || 'Spotify',
      tracks: p.tracks?.total ?? 0,
      image: p.images?.[0]?.url ?? null,
    }))
    // A handful of tracks will not fill a game.
    .filter((p) => p.tracks === 0 || p.tracks >= 10)

  const total = found?.playlists?.total ?? items.length
  return { items, total, next: raw.length ? offset + raw.length : total }
}

/** Pulls a round out of a playlist, capping any one act so it stays varied. */
export async function tracksFromPlaylist(playlistId: string, count: number, market: string): Promise<Track[]> {
  // A big playlist is often front-loaded by a few acts — the first hundred of
  // "This Is Taylor Swift" is one artist — so read further in before giving
  // up, but not the whole thing.
  const all: Track[] = []
  for (let offset = 0; offset < 300; offset += 100) {
    const page = await call<{ items: ({ track: SpotifyTrack | null } | null)[]; next?: string | null }>(
      `/playlists/${playlistId}/tracks?${new URLSearchParams({ limit: '100', offset: String(offset), market })}`,
    )
    const got = (page?.items ?? [])
      .map((i) => i?.track)
      .filter((t): t is SpotifyTrack => playable(t) && Boolean(t.name && t.artists?.length))
      .map(toTrack)
      .map(clean)
    all.push(...got)
    if (!page?.next || all.length >= count * 3) break
  }

  const perArtist = 2
  const used = new Map<string, number>()
  const seen = new Set<string>()
  const chosen: Track[] = []

  for (const track of shuffle(all)) {
    if (chosen.length >= count) break
    if (seen.has(songKey(track))) continue
    const act = norm(leadArtist(track.artist))
    const n = used.get(act) ?? 0
    if (n >= perArtist) continue
    seen.add(songKey(track))
    used.set(act, n + 1)
    chosen.push(track)
  }
  return chosen
}

/* ---------------- playback ---------------- */

export interface CommandResult {
  ok: boolean
  status: number
  /** Spotify's own reason when it gives one, e.g. NO_ACTIVE_DEVICE. */
  reason: string | null
}

/**
 * A player command that reports how it went.
 *
 * Commands used to go through call(), which returns null for every failure.
 * The play request could be refused outright — device gone, track restricted —
 * and nothing anywhere knew, so the room showed a clip running in silence.
 */
async function command(path: string, init: RequestInit = {}, attempt = 0): Promise<CommandResult> {
  let res: Response | null
  try {
    res = await authorised(path, init)
  } catch {
    // A token that couldn't be refreshed for want of a network is this too:
    // it used to come back as a 401 and tell the host their session expired.
    return { ok: false, status: 0, reason: 'NETWORK' }
  }
  if (!res) return { ok: false, status: 401, reason: 'NO_TOKEN' }

  if (res.status === 429 && attempt < 2) {
    // Waiting long mid-round is worse than failing visibly, so cap the pause.
    // A missing or unreadable header used to make that no pause at all.
    const wait = Math.min(retryAfter(res) ?? 1, 3)
    await new Promise((r) => setTimeout(r, wait * 1000))
    return command(path, init, attempt + 1)
  }
  if (res.ok) return { ok: true, status: res.status, reason: null }

  let reason: string | null = null
  try {
    const body = (await res.json()) as { error?: { reason?: string; message?: string } }
    reason = body.error?.reason ?? body.error?.message ?? null
  } catch {
    /* not every failure carries a body */
  }
  return { ok: false, status: res.status, reason }
}

/** Starts a track at its very beginning — the whole point of an intros game. */
export function playTrack(deviceId: string, uri: string, positionMs = 0): Promise<CommandResult> {
  return command(`/me/player/play?device_id=${deviceId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uris: [uri], position_ms: positionMs }),
  })
}

export async function resume(deviceId: string, positionMs: number): Promise<CommandResult> {
  await command(`/me/player/seek?position_ms=${Math.round(positionMs)}&device_id=${deviceId}`, { method: 'PUT' })
  // A failed seek only costs position; a failed play costs the sound, so that
  // is the result worth reporting.
  return command(`/me/player/play?device_id=${deviceId}`, { method: 'PUT' })
}

export function pausePlayback(deviceId: string): Promise<CommandResult> {
  return command(`/me/player/pause?device_id=${deviceId}`, { method: 'PUT' })
}
