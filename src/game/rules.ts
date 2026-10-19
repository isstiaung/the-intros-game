/**
 * How much of the track the room has heard, and what a correct guess is worth
 * at that point. The host walks down this ladder while nobody can get it, so
 * the prize shrinks as the clue grows.
 */
export const LADDER = [
  { ms: 3_000, points: 15, label: '3 seconds' },
  { ms: 5_000, points: 10, label: '5 seconds' },
  { ms: 10_000, points: 7, label: '10 seconds' },
  { ms: 15_000, points: 5, label: '15 seconds' },
  { ms: 30_000, points: 2, label: 'the lot' },
] as const

/** Docked for a wrong guess, at any rung of the ladder. */
export const POINTS_WRONG = -5

/** Default songs per game, and the sizes a host can pick between. */
export const ROUNDS_PER_GAME = 20
export const ROUND_COUNTS = [5, 10, 15, 20, 30, 50] as const

/**
 * The ceiling is what the thinnest source can actually supply: a decade or an
 * artist search returns 50 at most, so promising more would quietly short-change
 * the game.
 */
export const MAX_ROUNDS = 50

export const clampRounds = (n: number) =>
  Math.max(5, Math.min(Math.floor(Number.isFinite(n) ? n : ROUNDS_PER_GAME), MAX_ROUNDS))
export const MAX_PLAYERS = 12
export const NAME_MAX = 16
export const ROOM_CODE_LENGTH = 4

/**
 * The only messages a guest seat may send. Everything else is the host's, and
 * the room checks this set once, before the switch, so a new host-only message
 * cannot ship unguarded the way clipEnded once did.
 */
export const GUEST_MESSAGES: ReadonlySet<string> = new Set(['hello', 'ping', 'claim', 'vote', 'buzz'])

/**
 * Close codes the room uses when a socket must not come back. The client stops
 * reconnecting on any of these and shows the reason instead.
 */
export const ROOM_CLOSE = {
  removed: 4000,
  expired: 4001,
  noRoom: 4002,
  full: 4003,
  /** Someone in the room already has that name. Not final: the client asks for another and joins again. */
  nameTaken: 4004,
} as const

/** Everyone on the top score, or nobody when the top score is nothing. */
export function winners<P extends { score: number }>(players: P[]): P[] {
  const top = Math.max(...players.map((p) => p.score))
  if (!players.length || top <= 0) return []
  return players.filter((p) => p.score === top)
}

/** "Dave wins", "Dave and Priya tie", or "Nobody wins". */
export function winnerHeadline(players: { name: string; score: number }[]): string {
  const names = winners(players).map((p) => p.name)
  if (names.length === 0) return 'Nobody wins'
  if (names.length === 1) return `${names[0]} wins`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} tie`
}

/** The longest the last rung will run before it stops itself. */
export const CLIP_MS = 30_000

/**
 * Both modes play the music from the host's device, so exactly one Spotify
 * Premium account covers the whole room. Players never sign into anything.
 */
export const MODES = ['one-phone', 'buzzers'] as const
export type Mode = (typeof MODES)[number]

export const MODE_COPY: Record<Mode, { name: string; blurb: string; needsPhones: boolean }> = {
  'one-phone': {
    name: 'One Phone',
    blurb: 'Everyone’s in the room. Your phone plays the music and keeps score. Nobody else needs a thing.',
    needsPhones: false,
  },
  buzzers: {
    name: 'Buzzers In',
    blurb: 'Everyone’s in the room with a phone out. You play the music, they buzz and vote.',
    needsPhones: true,
  },
}

/** Scopes the Web Playback SDK and the player endpoints need. */
export const SPOTIFY_SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-modify-playback-state',
  'user-read-playback-state',
].join(' ')

export function pointsAtStage(stage: number): number {
  return LADDER[Math.min(stage, LADDER.length - 1)].points
}

export function clipMsAtStage(stage: number): number {
  return LADDER[Math.min(stage, LADDER.length - 1)].ms
}

export const isLastRung = (stage: number) => stage >= LADDER.length - 1

/** Unambiguous alphabet: no O/0, I/1, S/5 to shout across a noisy room. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRTUVWXYZ2346789'

export function makeRoomCode(rand: () => number = Math.random): string {
  let out = ''
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    out += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)]
  }
  return out
}

export function normaliseCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LENGTH)
}

/**
 * Splits text into what people see as characters. Capping by UTF-16 code units
 * cut emoji in half — a name of guitars ended in a replacement box on every
 * scoreboard — and could strand combining accents away from their letter.
 */
const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/**
 * Lazy on purpose: cleanName stops after sixteen graphemes, and materialising a
 * megabyte of hostile name first would stall the room's single thread.
 */
function* graphemes(text: string): Iterable<string> {
  if (segmenter) {
    for (const { segment } of segmenter.segment(text)) yield segment
    return
  }
  yield* text
}

/** Room for a full name of emoji families, but not for a name stacked with accents. */
const NAME_UNITS_MAX = NAME_MAX * 4

/** A UTF-16 prefix that never ends on a dangling high surrogate. */
function unitsPrefix(text: string, units: number): string {
  const cut = text.slice(0, units)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let name = ''
  let count = 0
  for (const g of graphemes(raw.replace(/\s+/g, ' ').trim())) {
    if (count === NAME_MAX) break
    if (name.length + g.length > NAME_UNITS_MAX) {
      // A single grapheme wider than the whole budget still yields a name,
      // truncated, rather than nothing.
      if (!name) name = unitsPrefix(g, NAME_UNITS_MAX)
      break
    }
    name += g
    count++
  }
  return name.trim()
}

/**
 * One of each name per room, whatever the case: two Daves on one scoreboard
 * cannot be told apart, and "dave" joining beside "Dave" is the same person.
 */
export const sameName = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

/**
 * What a joiner who gave no name is called. Numbered, because names are one
 * per room: a second nameless phone would otherwise be turned away as a
 * duplicate of the first.
 */
export function defaultName(taken: string[]): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? 'Player' : `Player ${n}`
    if (!taken.some((t) => sameName(t, name))) return name
  }
}
