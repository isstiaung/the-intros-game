import type { Track } from '@/game/types'
import type { Genre } from '@/game/genres'

const ENDPOINT = 'https://itunes.apple.com/search'

/** Versions that make a track unfair or unrecognisable in a guessing game. */
const BAD_VERSION =
  /(\b(live|karaoke|instrumental|cover|tribute|demo|remix|re-?mix|radio edit|extended|acoustic|reprise|backing track|made popular by|in the style of|arranged|epic version|orchestral version|piano version|8-?bit|lullaby|music box)\b|\barr\.)/i

/** Reissue noise that clutters the reveal card: "(2012 Remaster)", "- Mono" etc. */
const VERSION_SUFFIX =
  /\s*[([-]\s*(\d{4}\s*)?(digital\s+)?(remaster(ed)?|mono|stereo|album version|single version|deluxe|expanded|anniversary|edition|bonus track)[^)\]]*[)\]]?\s*$/i

const norm = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()

/** The lead credit, before any collaborator or featured artist. */
const primaryArtist = (name: string) => name.split(/,| & | feat\.?| featuring | with /i)[0]

/**
 * Apple's artistTerm search is fuzzy and will happily return a soundtrack whose
 * credit merely *contains* the seed word. Match on the lead credit instead.
 */
function isSeedArtist(artistName: string, seed: string): boolean {
  const s = norm(seed)
  return norm(artistName) === s || norm(primaryArtist(artistName)) === s
}

/** Strips reissue suffixes, repeatedly, so "X (Remastered) (2011)" comes out clean. */
export function displayTitle(raw: string): string {
  let out = raw
  for (let i = 0; i < 3; i++) {
    const next = out.replace(VERSION_SUFFIX, '').trim()
    if (next === out || !next) break
    out = next
  }
  return out || raw
}

interface AppleResult {
  trackId?: number
  trackName?: string
  artistName?: string
  collectionName?: string
  artworkUrl100?: string
  releaseDate?: string
  previewUrl?: string
  isStreamable?: boolean
}

/** Apple ships 100px art; the same URL serves larger sizes. */
function upscale(art: string | undefined): string | null {
  if (!art) return null
  return art.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/600x600bb.$1')
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Runs tasks with a ceiling on concurrency, to stay well inside Apple's rate limits. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++
      out[i] = await fn(items[i])
    }
  })
  await Promise.all(workers)
  return out
}

async function search(params: Record<string, string>): Promise<AppleResult[]> {
  const url = `${ENDPOINT}?${new URLSearchParams({ ...params, entity: 'song' })}`
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return []
    const body = (await res.json()) as { results?: AppleResult[] }
    return body.results ?? []
  } catch {
    return []
  }
}

function toTrack(r: AppleResult): Track {
  return {
    id: String(r.trackId),
    name: displayTitle(r.trackName!),
    artist: r.artistName!,
    album: r.collectionName ? displayTitle(r.collectionName) : '',
    artwork: upscale(r.artworkUrl100),
    year: r.releaseDate ? r.releaseDate.slice(0, 4) : null,
    previewUrl: r.previewUrl!,
  }
}

const playable = (r: AppleResult) =>
  Boolean(r.previewUrl && r.trackName && r.artistName && r.trackId) && !BAD_VERSION.test(r.trackName!)

async function songsByArtist(artist: string, country: string): Promise<Track[]> {
  const results = await search({ term: artist, attribute: 'artistTerm', limit: '30', country })
  // Apple's artistTerm is fuzzy and will return soundtracks whose credit merely
  // contains the seed word, so match on the lead credit.
  return results.filter((r) => playable(r) && isSeedArtist(r.artistName!, artist)).map(toTrack)
}

/**
 * For named pieces. The seed phrase already names the real artist, so rank
 * candidates by how much of their credit appears in it — otherwise a search for
 * the Jurassic Park theme happily returns a piano-cover act.
 */
async function songByPhrase(phrase: string, country: string): Promise<Track | null> {
  const results = (await search({ term: phrase, limit: '10', country })).filter(playable)
  if (!results.length) return null

  const phraseTokens = new Set(norm(phrase).split(' '))
  const overlap = (value: string) =>
    norm(value)
      .split(' ')
      .filter((t) => t.length > 2 && phraseTokens.has(t)).length

  // Title agreement matters more than credit: it separates the actual theme
  // from another cue by the same composer.
  const score = (r: AppleResult) => overlap(r.trackName!) * 2 + overlap(r.artistName!)

  let best = results[0]
  let bestScore = score(best)
  for (const r of results.slice(1)) {
    const s = score(r)
    if (s > bestScore) {
      best = r
      bestScore = s
    }
  }
  return toTrack(best)
}

/**
 * Builds a round queue for a genre. Artist-seeded genres round-robin across a
 * random handful of acts so one band can't own the game; track-seeded genres
 * look up the named pieces directly.
 */
export async function buildQueue(
  genre: Genre,
  count: number,
  opts: { country?: string; rand?: () => number; perArtist?: number } = {},
): Promise<Track[]> {
  const { country = 'GB', rand = Math.random, perArtist = 2 } = opts

  if (genre.kind === 'track') {
    // Over-fetch: some phrases won't resolve to anything playable.
    const picked = shuffle(genre.tracks, rand).slice(0, count + 6)
    const found = await mapLimit(picked, 8, (phrase) => songByPhrase(phrase, country))

    const seen = new Set<string>()
    const out: Track[] = []
    for (const track of found) {
      if (!track) continue
      const key = norm(`${track.artist}::${track.name}`)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(track)
    }
    return shuffle(out, rand).slice(0, count)
  }

  // Enough artists to fill the queue even if some return nothing.
  const needed = Math.ceil(count / perArtist) + 4
  const picked = shuffle(genre.seeds, rand).slice(0, needed)
  const batches = await mapLimit(picked, 8, (a) => songsByArtist(a, country))

  const seenTrack = new Set<string>()
  const perArtistCount = new Map<string, number>()
  const chosen: Track[] = []
  const pools = batches.map((b) => shuffle(b, rand))

  // Round-robin by depth so the queue isn't front-loaded with a single act.
  for (let depth = 0; depth < 30 && chosen.length < count; depth++) {
    for (const pool of pools) {
      if (chosen.length >= count) break
      const track = pool[depth]
      if (!track) continue

      const dedupeKey = norm(`${track.artist}::${track.name}`)
      if (seenTrack.has(dedupeKey)) continue

      const used = perArtistCount.get(track.artist) ?? 0
      if (used >= perArtist) continue

      seenTrack.add(dedupeKey)
      perArtistCount.set(track.artist, used + 1)
      chosen.push(track)
    }
  }

  return shuffle(chosen, rand).slice(0, count)
}
