import { expect, test } from '@playwright/test'
import {
  cleanTitle,
  findClientId,
  getMe,
  getToken,
  isClientId,
  norm,
  onExpired,
  pausePlayback,
  searchArtists,
  searchPlaylists,
  songKey,
  SpotifyError,
  withoutCredits,
} from '@/lib/spotify'

const ID = '68f226a0b1c2d3e4f5a6b7c8d9e0f1a2'

test.describe('finding a client ID in whatever was pasted', () => {
  test('takes the bare ID, with whitespace and capitals', () => {
    expect(findClientId(`  ${ID.toUpperCase()}\n`)).toBe(ID)
    expect(isClientId(ID)).toBe(true)
  })

  test('takes the dashboard address of the app, including its settings page', () => {
    expect(findClientId(`https://developer.spotify.com/dashboard/${ID}`)).toBe(ID)
    expect(findClientId(`https://developer.spotify.com/dashboard/${ID}/settings`)).toBe(ID)
  })

  test('refuses anything without a full ID in it', () => {
    expect(findClientId('https://developer.spotify.com/dashboard')).toBeNull()
    expect(findClientId(ID.slice(0, 31))).toBeNull()
    expect(findClientId('')).toBeNull()
  })
})

test.describe('folding titles to spot the same song twice', () => {
  test('ignores case, accents and punctuation', () => {
    expect(norm('Beyoncé — Halo!')).toBe(norm('beyonce halo'))
  })

  test('keeps letters in every script, so distinct songs stay distinct', () => {
    // Keeping only a–z made both of these "", and so the same song.
    expect(norm('夜に駆ける')).not.toBe(norm('アイドル'))
    expect(norm('Кино')).toBe('кино')
    expect(norm('तुम ही हो')).not.toBe('')
  })

  test('keeps the marks that make a different word outside Latin script', () => {
    expect(norm('तुम')).not.toBe(norm('तम'))
    expect(norm('かがみ')).not.toBe(norm('かかみ'))
  })
})

test.describe('tidying a title for the card', () => {
  test('drops reissue noise set off by " - " or a bracket', () => {
    expect(cleanTitle('Wonderwall - Remastered')).toBe('Wonderwall')
    expect(cleanTitle('Heroes (2017 Remaster)')).toBe('Heroes')
    expect(cleanTitle('Hey Jude - Remastered 2015')).toBe('Hey Jude')
    expect(cleanTitle('Song - Mono / 2011 Remaster')).toBe('Song')
    expect(cleanTitle('Song - 25th Anniversary Edition')).toBe('Song')
  })

  test('drops radio and single edits', () => {
    expect(cleanTitle('Song - Radio Edit')).toBe('Song')
    expect(cleanTitle('Song (Single Edit)')).toBe('Song')
    expect(cleanTitle('Song - Radio Version')).toBe('Song')
  })

  test('peels stacked suffixes one at a time', () => {
    expect(cleanTitle('Song (Mono) - 2009 Remaster')).toBe('Song')
  })

  test('leaves a hyphen inside the title alone', () => {
    // The regression: "-Mono" matched and the card read "Anti".
    expect(cleanTitle('Anti-Monotony')).toBe('Anti-Monotony')
    expect(cleanTitle('Half-Remastered Dreams')).toBe('Half-Remastered Dreams')
  })

  test('needs the keyword as a whole word, and never empties a title', () => {
    expect(cleanTitle('Monolith (Remastered)')).toBe('Monolith')
    expect(cleanTitle('Stereo Love')).toBe('Stereo Love')
    expect(cleanTitle('(Remastered)')).toBe('(Remastered)')
  })
})

test.describe('spotting the same song twice', () => {
  const same = (a: [string, string], b: [string, string]) =>
    songKey({ name: a[0], artist: a[1] }) === songKey({ name: b[0], artist: b[1] })

  test('ignores who else is billed', () => {
    expect(same(['Old Town Road (feat. Billy Ray Cyrus)', 'Lil Nas X, Billy Ray Cyrus'], ['Old Town Road', 'Lil Nas X'])).toBe(true)
    expect(same(['Song [feat X]', 'Act'], ['Song', 'Act'])).toBe(true)
    expect(same(['Song - feat. X', 'Act'], ['Song', 'Act'])).toBe(true)
    expect(same(['Song (with X)', 'Act, X'], ['Song', 'Act'])).toBe(true)
  })

  test('ignores the film a song is from', () => {
    expect(same(['Tum Hi Ho (From "Aashiqui 2")', 'Arijit Singh, Mithoon'], ['Tum Hi Ho', 'Arijit Singh'])).toBe(true)
    expect(same(['Jai Ho (From “Slumdog Millionaire”)', 'A.R. Rahman'], ['Jai Ho', 'A.R. Rahman'])).toBe(true)
  })

  test('keeps different songs and different acts apart', () => {
    expect(same(['Hello', 'Adele'], ['Hello', 'Lionel Richie'])).toBe(false)
    expect(same(['Song (Without You)', 'Act'], ['Song', 'Act'])).toBe(false)
    expect(same(['Song (Live)', 'Act'], ['Song', 'Act'])).toBe(false)
  })
})

test.describe('taking the billing off the end of a title', () => {
  test('drops a trailing feat, with or from', () => {
    expect(withoutCredits('Tum Hi Ho (From "Aashiqui 2")')).toBe('Tum Hi Ho')
    expect(withoutCredits('Peaches (feat. Daniel Caesar & Giveon)')).toBe('Peaches')
    expect(withoutCredits('Song (with X) [feat. Y]')).toBe('Song')
    expect(withoutCredits('Song - ft. X')).toBe('Song')
  })

  test('leaves a title that only looks like billing', () => {
    expect(withoutCredits('Stay With Me')).toBe('Stay With Me')
    expect(withoutCredits('Song (Without You)')).toBe('Song (Without You)')
    expect(withoutCredits('(With You)')).toBe('(With You)')
  })
})

/* ---------------- the link through a bad moment ---------------- */

const STORE = 'intros:spotify'

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

const tokens = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    // Due for a refresh, so every call below goes through one.
    expiresAt: Date.now() - 1000,
    linkedAt: Date.now(),
    lastUsedAt: Date.now(),
    ...over,
  })

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const ME = { id: 'host', display_name: 'Host', product: 'premium', country: 'IN' }

test.describe('keeping the link through a bad moment', () => {
  const realFetch = globalThis.fetch
  let local: ReturnType<typeof fakeStorage>
  let ended = 0
  let unsubscribe = () => {}

  /** Answers Spotify's token endpoint and Web API, in place of the network. */
  const answer = (respond: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => respond(String(input), init)) as typeof fetch
  }
  const isRefresh = (url: string) => url.includes('accounts.spotify.com/api/token')
  const stored = () => JSON.parse(local.getItem(STORE) ?? 'null') as { accessToken: string; refreshToken: string } | null

  test.beforeEach(() => {
    local = fakeStorage()
    for (const [name, value] of [['localStorage', local], ['sessionStorage', fakeStorage()]] as const) {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    }
    local.setItem(STORE, tokens())
    ended = 0
    unsubscribe = onExpired(() => ended++)
  })

  test.afterEach(() => {
    globalThis.fetch = realFetch
    unsubscribe()
  })

  test('no network is not an expired session, and the tokens stay', async () => {
    answer(() => {
      throw new TypeError('Failed to fetch')
    })
    await expect(getToken()).rejects.toMatchObject({ kind: 'unreachable', status: 0 })
    expect(stored()?.refreshToken).toBe('old-refresh')
    expect(ended).toBe(0)
  })

  test('a 5xx or a rate limit on refresh keeps the tokens too', async () => {
    for (const status of [503, 429]) {
      answer(() => reply(status))
      await expect(getToken()).rejects.toMatchObject({ kind: 'unreachable', status })
      expect(stored()?.refreshToken).toBe('old-refresh')
    }
    expect(ended).toBe(0)
  })

  test('getMe through an outage throws rather than reading as logged out', async () => {
    local.setItem(STORE, tokens({ expiresAt: Date.now() + 3_600_000 }))
    answer(() => reply(502))
    await expect(getMe()).rejects.toBeInstanceOf(SpotifyError)
    expect(stored()).not.toBeNull()
  })

  test('a refused refresh with nothing newer stored ends the link, and says so', async () => {
    answer(() => reply(400, { error: 'invalid_grant' }))
    await expect(getToken()).resolves.toBeNull()
    expect(stored()).toBeNull()
    expect(ended).toBe(1)
  })

  test('a refresh another tab already spent takes that tab’s new tokens', async () => {
    answer((url) => {
      // The other tab won the race: Spotify rotated the refresh token for it,
      // and refuses the one this tab sent.
      local.setItem(STORE, tokens({ accessToken: 'new-access', refreshToken: 'new-refresh', expiresAt: Date.now() + 3_600_000 }))
      return isRefresh(url) ? reply(400, { error: 'invalid_grant' }) : reply(200, ME)
    })
    await expect(getToken()).resolves.toBe('new-access')
    expect(stored()?.refreshToken).toBe('new-refresh')
    expect(ended).toBe(0)
  })

  test('the other tab’s tokens may land just after the refusal', async () => {
    answer(() => {
      setTimeout(() => local.setItem(STORE, tokens({ accessToken: 'late-access', refreshToken: 'late-refresh' })), 100)
      return reply(400, { error: 'invalid_grant' })
    })
    await expect(getToken()).resolves.toBe('late-access')
    expect(ended).toBe(0)
  })

  test('a 401 gets a fresh token and one more go', async () => {
    local.setItem(STORE, tokens({ expiresAt: Date.now() + 3_600_000 }))
    const used: string[] = []
    answer((url, init) => {
      if (isRefresh(url)) return reply(200, { access_token: 'fresh-access', expires_in: 3600 })
      const auth = new Headers(init?.headers).get('authorization') ?? ''
      used.push(auth)
      return auth === 'Bearer fresh-access' ? reply(200, ME) : reply(401)
    })
    await expect(getMe()).resolves.toMatchObject({ id: 'host' })
    expect(used).toEqual(['Bearer old-access', 'Bearer fresh-access'])
    expect(ended).toBe(0)
  })

  test('a 401 straight after a refresh ends the link', async () => {
    answer((url) => (isRefresh(url) ? reply(200, { access_token: 'fresh-access', expires_in: 3600 }) : reply(401)))
    await expect(getMe()).resolves.toBeNull()
    expect(stored()).toBeNull()
    expect(ended).toBe(1)
  })

  test('a search that couldn’t happen fails, while one that found nothing is empty', async () => {
    local.setItem(STORE, tokens({ expiresAt: Date.now() + 3_600_000 }))
    answer(() => reply(503))
    await expect(searchPlaylists('yacht rock', 'IN')).rejects.toMatchObject({ kind: 'unreachable', status: 503 })
    await expect(searchArtists('Oasis', 'IN')).rejects.toBeInstanceOf(SpotifyError)

    answer(() => reply(200, { playlists: { total: 0, items: [] }, artists: { items: [] } }))
    await expect(searchPlaylists('nothing at all', 'IN')).resolves.toMatchObject({ items: [] })
    await expect(searchArtists('nobody', 'IN')).resolves.toEqual([])
  })

  test('a player command through an outage reads as unreachable, not as an expired session', async () => {
    answer(() => {
      throw new TypeError('Failed to fetch')
    })
    await expect(pausePlayback('device')).resolves.toMatchObject({ ok: false, status: 0, reason: 'NETWORK' })
    expect(stored()).not.toBeNull()
  })
})
