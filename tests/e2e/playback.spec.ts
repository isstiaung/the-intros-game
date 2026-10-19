import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { type Client, connect, createRoom, fakeSpotify, notice, openHost, playbackLines, startRound, tracks, until } from './helpers'

const play = (page: Page) => page.getByRole('button', { name: '▶ Play', exact: true })
const pause = (page: Page) => page.getByRole('button', { name: '❚❚ Pause', exact: true })
const ready = (page: Page) => page.getByText(/Spotify ready/)
const storedLink = (page: Page) => page.evaluate(() => localStorage.getItem('intros:spotify'))

/** Spotify's tokens as this browser stored them, for a spec that needs them stale or spent. */
interface StoredAuth {
  accessToken: string
  refreshToken: string
  expiresAt: number
  linkedAt: number
  lastUsedAt: number
}

/**
 * openHost, with the tokens given. They are seeded once per tab rather than on
 * every load, so a reload finds whatever the page itself has stored since.
 */
async function openHostWith(context: BrowserContext, code: string, host: Client, auth: StoredAuth): Promise<Page> {
  await context.addInitScript(
    ([room, id, secret, stored]) => {
      localStorage.setItem('intros:identity', JSON.stringify({ playerId: id, name: 'Host' }))
      localStorage.setItem(`intros:seat:${room}`, JSON.stringify({ playerId: id, secret }))
      if (sessionStorage.getItem('test:seeded')) return
      sessionStorage.setItem('test:seeded', '1')
      localStorage.setItem('intros:spotify', stored)
    },
    [code, host.id, host.secret, JSON.stringify(auth)] as const,
  )
  const page = await context.newPage()
  await page.goto(`/host/${code}`)
  return page
}

/** Tokens that are due a refresh the moment the page asks for one. */
const staleTokens = (refreshToken = 'spent'): StoredAuth => ({
  accessToken: 'stale',
  refreshToken,
  expiresAt: Date.now() - 1000,
  linkedAt: Date.now(),
  lastUsedAt: Date.now(),
})

/** A room in round one with Spotify stood in, but the host screen not yet open. */
async function roundReady(context: BrowserContext) {
  const code = await createRoom()
  const host = await connect(code, { name: 'Host', asHost: true })
  await startRound(host)
  const spotify = await fakeSpotify(context)
  return { code, host, spotify }
}

/** Moves to a long rung and plays until the SDK reports sound, so a spec has time to act mid-clip. */
async function soundOnALongRung(host: Client, page: Page) {
  host.send({ t: 'setStage', stage: 3 })
  await until(() => host.view.round?.stage === 3, 'a long rung')
  await page.evaluate(() => {
    window.__sdk.playing = true
  })
  await play(page).click()
  await until(() => host.view.round?.clip.status === 'playing' && !host.view.round.clip.starting, 'the first note')
}

/**
 * Gives the SDK stand-in the local pause the real SDK has, counted, so a spec
 * can tell which way a stop went. It wraps the stand-in as it loads.
 */
function withLocalPause() {
  type Sdk = { Player: (...args: unknown[]) => Record<string, unknown> }
  let installed: Sdk | undefined
  Object.defineProperty(window, 'Spotify', {
    configurable: true,
    get: () => installed,
    set(sdk: Sdk) {
      const Player = sdk.Player
      sdk.Player = function (...args: unknown[]) {
        const player = Player(...args)
        player.pause = async () => {
          const state = (window as unknown as { __sdk: { playing: boolean; localPauses?: number } }).__sdk
          state.localPauses = (state.localPauses ?? 0) + 1
          state.playing = false
        }
        return player
      }
      installed = sdk
    },
  })
}

/** A room in round one with the host screen open and Spotify stood in. */
async function hostRound(context: BrowserContext, queue = tracks(20)) {
  const code = await createRoom()
  const host = await connect(code, { name: 'Host', asHost: true })
  await startRound(host, queue)
  const spotify = await fakeSpotify(context)
  const page = await openHost(context, code, host)
  await expect(play(page)).toBeEnabled()
  return { code, host, spotify, page }
}

test.describe('which songs get queued', () => {
  test('tracks Spotify cannot play never reach the queue', async ({ context }) => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const spotify = await fakeSpotify(context)
    const song = (id: string, extra: Record<string, unknown> = {}) => ({
      track: { id, uri: `spotify:track:${id}`, name: id, artists: [{ name: `by ${id}` }], album: { name: 'A', images: [] }, ...extra },
    })
    spotify.playlist = [
      ...Array.from({ length: 12 }, (_, i) => song(`good${i}`, { is_playable: true })),
      song('region-locked', { is_playable: false }),
      song('local-file', { uri: 'spotify:local:::Mixtape:120', is_local: true }),
      song('podcast', { uri: 'spotify:episode:abc' }),
      { track: null },
    ]

    host.send({ t: 'setRoundCount', count: 50 })
    host.send({ t: 'nominateGenres', genreIds: [] })
    host.send({ t: 'chooseGenre', option: { id: 'playlist:mixed', label: 'Mixed', emoji: '🎧' } })
    host.send({ t: 'start' })
    await until(() => host.view.phase === 'loading', 'loading')

    await openHost(context, code, host) // the host's browser builds the queue from the playlist
    await until(() => host.view.phase === 'round', 'the queue', 20_000)
    expect(host.view.totalRounds).toBe(12)
    host.close()
  })
})

test.describe('when a clip goes silent', () => {
  test('a refused play is named, freezes the clip, unlocks audio in the click, and is logged', async ({ context }) => {
    const { code, host, spotify, page } = await hostRound(context)
    spotify.playStatus = 403
    await play(page).click()

    await expect(notice(page)).toContainText('won’t play that song')
    expect(await page.evaluate(() => window.__sdk.activations)).toBeGreaterThan(0)
    await until(() => host.view.round?.clip.status === 'paused', 'the clip to freeze')
    await expect
      .poll(() => playbackLines(code).some((l) => l.includes('play-rejected') && l.includes('"status":403')))
      .toBe(true)
    host.close()
  })

  test('Try again starts a fresh take and stays quiet once sound really starts', async ({ context }) => {
    const { host, spotify, page } = await hostRound(context)
    spotify.playStatus = 403
    await play(page).click()
    await expect(notice(page)).toBeVisible()

    spotify.playStatus = 204
    await page.evaluate(() => {
      window.__sdk.playing = true
    })
    const before = spotify.plays.length
    await notice(page).getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => spotify.plays.length).toBeGreaterThan(before)
    await until(() => host.view.round?.take === 1, 'a fresh take')

    await page.waitForTimeout(5000) // longer than the silence check, to prove it stays quiet
    await expect(notice(page)).toHaveCount(0)
    host.close()
  })

  test('Play after a refused start loads this track rather than resuming the device', async ({ context }) => {
    const { host, spotify, page } = await hostRound(context)
    spotify.playStatus = 403
    await play(page).click()
    await until(() => host.view.round?.clip.status === 'paused', 'the freeze')

    spotify.playStatus = 204
    await page.evaluate(() => {
      window.__sdk.playing = true
    })
    const before = spotify.plays.length
    await play(page).click()
    await expect.poll(() => spotify.plays.slice(before)).toContain(host.view.track!.uri)
    // A bare resume replays whatever the device last loaded: the previous song.
    expect(spotify.plays.slice(before)).not.toContain('(resume)')
    host.close()
  })

  test('an accepted start that makes no sound is caught, even after a short rung ends', async ({ context }) => {
    const { host, page } = await hostRound(context)
    await play(page).click() // the SDK stand-in stays silent
    await expect(notice(page)).toContainText('No sound came out', { timeout: 12_000 })
    host.close()
  })

  test('a slow play request is not mistaken for silence', async ({ context }) => {
    const { host, spotify, page } = await hostRound(context)
    spotify.playDelay = 5000
    await play(page).click()
    await page.waitForTimeout(4800)
    await page.evaluate(() => {
      window.__sdk.playing = true // the sound arrives with the slow response
    })
    await page.waitForTimeout(2500)
    await expect(notice(page)).toHaveCount(0)
    host.close()
  })

  test('pausing before sound starts is not mistaken for silence', async ({ context }) => {
    const { host, spotify, page } = await hostRound(context)
    spotify.playDelay = 1500
    await play(page).click()
    await page.getByRole('button', { name: '❚❚ Pause', exact: true }).click()
    await page.waitForTimeout(6500)
    await expect(notice(page)).toHaveCount(0)
    host.close()
  })

  test('a play that lands after the clip stopped is silenced', async ({ context }) => {
    const { spotify, host, page } = await hostRound(context)
    spotify.playDelay = 1500
    await play(page).click()
    await page.getByRole('button', { name: '❚❚ Pause', exact: true }).click()
    await expect.poll(() => spotify.pauses).toBeGreaterThan(0)
    const stopsBeforeItLands = spotify.pauses
    // The stop above went out while the play was still in flight, so it held
    // nothing back; the play must be stopped once it lands.
    await expect.poll(() => spotify.pauses, { timeout: 4000 }).toBeGreaterThan(stopsBeforeItLands)
    host.close()
  })

  test('a double-click on Play plays, rather than playing and pausing', async ({ context }) => {
    const { host, page } = await hostRound(context)
    await page.evaluate(() => {
      window.__sdk.playing = true
    })
    await play(page).dblclick()
    await until(() => host.view.round?.clip.status === 'playing', 'play')
    await page.waitForTimeout(400)
    expect(host.view.round?.clip.status).toBe('playing')
    host.close()
  })

  test('Play after pausing before any sound starts the song again', async ({ context }) => {
    const { spotify, host, page } = await hostRound(context)
    spotify.playDelay = 800
    await play(page).click()
    await page.getByRole('button', { name: '❚❚ Pause', exact: true }).click()
    await until(() => host.view.round?.clip.status === 'paused', 'pause')
    await play(page).click()
    await expect.poll(() => spotify.plays.filter((p) => p.startsWith('spotify:track:')).length).toBe(2)
    host.close()
  })

  test('the clock waits for the first note, then runs', async ({ context }) => {
    const { spotify, host, page } = await hostRound(context)
    spotify.playDelay = 700
    await play(page).click()
    const record = page.locator('.record')
    await expect(record).toHaveAttribute('data-state', 'starting')
    await page.waitForTimeout(1200)
    await expect(page.locator('.record__count')).toHaveText('3.0')

    await page.evaluate(() => {
      window.__sdk.playing = true
    })
    await expect(record).toHaveAttribute('data-state', 'playing')
    await until(() => host.view.round?.clip.starting === undefined, 'the re-stamp')
    await expect(page.locator('.record__count')).not.toHaveText('3.0')
    host.close()
  })

  test('the browser blocking autoplay is named', async ({ context }) => {
    const { host, page } = await hostRound(context)
    await page.evaluate(() => window.__sdk.L.autoplay_failed?.())
    await expect(notice(page)).toContainText('blocked the sound')
    host.close()
  })

  test('nothing can start a clip while the device is reconnecting', async ({ context }) => {
    const { host, page } = await hostRound(context)
    await page.evaluate(() => window.__sdk.L.not_ready?.({ device_id: 'device-1' }))

    const waiting = page.getByRole('button', { name: 'Waiting for Spotify…' })
    await expect(waiting.first()).toBeVisible()
    for (const button of await waiting.all()) await expect(button).toBeDisabled()
    expect(host.view.round?.clip.status).toBe('cued')

    await page.evaluate(() => window.__sdk.L.ready?.({ device_id: 'device-back' }))
    await expect(play(page)).toBeEnabled()
    host.close()
  })

  test('a 404 re-registers the device instead of stranding the host', async ({ context }) => {
    const { host, spotify, page } = await hostRound(context)
    spotify.playStatus = 404
    await play(page).click()
    await expect.poll(() => page.evaluate(() => window.__sdk.disconnects)).toBeGreaterThan(0)

    spotify.playStatus = 204
    await expect(play(page)).toBeEnabled()
    expect(await page.evaluate(() => window.__sdk.connects)).toBeGreaterThan(1)
    host.close()
  })
})

test.describe('the hint', () => {
  test('gives the answer away one step at a time', async ({ context }) => {
    const { host, page } = await hostRound(
      context,
      tracks(20, () => ({ name: "Don't Look Back in Anger", artist: 'Oasis' })),
    )
    const title = page.locator('.hint__title')

    await page.getByRole('button', { name: 'Hint' }).click()
    await expect(title).toHaveText("___'_ ____ ____ __ _____")

    await page.getByRole('button', { name: '+ Letter' }).click()
    await page.getByRole('button', { name: '+ Letter' }).click()
    // Word starts first, and the apostrophe keeps "Don't" a single word.
    await expect(title).toHaveText("D__'_ L___ ____ __ _____")
    await expect(page.locator('.hint')).not.toContainText('Oasis')

    await page.getByRole('button', { name: 'Artist', exact: true }).click()
    await expect(page.locator('.hint')).toContainText('by Oasis')

    await page.getByRole('button', { name: 'Everything' }).click()
    await expect(title).toHaveText("Don't Look Back in Anger")
    host.close()
  })
})

test.describe('the reveal', () => {
  test('plays the whole song, and moving on silences it', async ({ context }) => {
    const { host, spotify, page } = await hostRound(context)
    host.send({ t: 'reveal' })
    await until(() => host.view.phase === 'reveal', 'the reveal')

    await page.getByRole('button', { name: '▶ Play the song' }).click()
    await expect.poll(() => spotify.plays.at(-1)).toBe(host.view.revealed!.uri)
    await expect(page.getByRole('button', { name: '❚❚ Stop the song' })).toBeVisible()

    const pauses = spotify.pauses
    await page.getByRole('button', { name: 'Next song' }).click()
    await expect.poll(() => spotify.pauses).toBeGreaterThan(pauses)
    await expect(page.getByRole('button', { name: 'Hint' })).toBeVisible()
    host.close()
  })

  test('a failed Play the song does not follow the room to the next reveal', async ({ context }) => {
    const { host, spotify, page } = await hostRound(context)
    spotify.playStatus = 403
    host.send({ t: 'reveal' })
    await until(() => host.view.phase === 'reveal', 'the reveal')

    await page.getByRole('button', { name: '▶ Play the song' }).click()
    await expect(page.getByText('Spotify won’t play that song')).toBeVisible()

    host.send({ t: 'next' })
    await until(() => host.view.phase === 'round', 'the next round')
    host.send({ t: 'reveal' })
    await until(() => host.view.phase === 'reveal', 'the second reveal')
    await expect(page.getByRole('button', { name: '▶ Play the song' })).toBeVisible()
    await expect(page.getByText('Spotify won’t play that song')).toHaveCount(0)
    host.close()
  })
})

test.describe('when Spotify has a bad moment', () => {
  test('a brief outage reads as retrying, keeps the link, and recovers by itself', async ({ context }) => {
    const { code, host } = await roundReady(context)
    let down = true
    await context.route('https://api.spotify.com/v1/me', (route) =>
      down ? route.fulfill({ status: 503, body: '' }) : route.fallback(),
    )
    const page = await openHost(context, code, host)

    await expect(page.getByText('Can’t reach Spotify — retrying.')).toBeVisible()
    // The regression: this read as an expired session, and the only way on wiped the link.
    await expect(page.getByRole('button', { name: 'Link Spotify again' })).toHaveCount(0)
    expect(await storedLink(page)).not.toBeNull()

    down = false
    await expect(ready(page)).toBeVisible({ timeout: 15_000 })
    await expect(play(page)).toBeEnabled()
    host.close()
  })

  test('Try again on an error reconnects without unlinking', async ({ context }) => {
    const { host, page } = await hostRound(context)
    await page.evaluate(() => window.__sdk.L.initialization_error?.({ message: 'The browser blocked the Spotify player.' }))
    const panel = page.locator('.panel').filter({ hasText: 'blocked the Spotify player' })
    await expect(panel.getByRole('button', { name: 'Link Spotify again' })).toBeVisible()

    const connects = await page.evaluate(() => window.__sdk.connects)
    await panel.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(ready(page)).toBeVisible()
    expect(await page.evaluate(() => window.__sdk.connects)).toBeGreaterThan(connects)
    expect(await storedLink(page)).not.toBeNull()
    await expect(play(page)).toBeEnabled()
    host.close()
  })

  test('a refresh another tab already spent takes that tab’s tokens rather than logging out', async ({ context }) => {
    const { code, host } = await roundReady(context)
    const bearers: string[] = []
    await context.route('https://api.spotify.com/v1/me', (route) => {
      bearers.push(route.request().headers().authorization ?? '')
      return route.fallback()
    })
    await context.route('https://accounts.spotify.com/api/token', async (route) => {
      // The other tab won the race: Spotify rotated the refresh token for it,
      // and refuses the one this tab sent.
      await route
        .request()
        .frame()
        .page()
        .evaluate(() =>
          localStorage.setItem(
            'intros:spotify',
            JSON.stringify({
              accessToken: 'rotated',
              refreshToken: 'fresh',
              expiresAt: Date.now() + 3_600_000,
              linkedAt: Date.now(),
              lastUsedAt: Date.now(),
            }),
          ),
        )
      return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant' }) })
    })
    const page = await openHostWith(context, code, host, staleTokens())

    await expect(ready(page)).toBeVisible()
    expect(bearers).toContain('Bearer rotated')
    expect(JSON.parse((await storedLink(page)) ?? 'null')?.refreshToken).toBe('fresh')
    host.close()
  })

  test('a refresh Spotify refuses outright ends the link, and says what to do', async ({ context }) => {
    const { code, host } = await roundReady(context)
    await context.route('https://accounts.spotify.com/api/token', (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant' }) }),
    )
    const page = await openHostWith(context, code, host, staleTokens())

    await expect(page.getByText('Spotify ended the session')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Link Spotify again' })).toBeVisible()
    // Nothing to retry: only a new login brings it back.
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    expect(await storedLink(page)).toBeNull()
    host.close()
  })
})

test.describe('stopping the sound', () => {
  test('Pause silences the player in the page, without waiting on a round trip', async ({ context }) => {
    await context.addInitScript(withLocalPause)
    const { host, page } = await hostRound(context)
    await soundOnALongRung(host, page)

    // The Web API is slow today. The room must not have to wait for it.
    await context.route('https://api.spotify.com/v1/me/player/pause?*', async (route) => {
      await new Promise((r) => setTimeout(r, 3000))
      return route.fallback()
    })
    await pause(page).click()
    await expect
      .poll(() => page.evaluate(() => (window.__sdk as { localPauses?: number }).localPauses ?? 0), { timeout: 1000 })
      .toBeGreaterThan(0)
    expect(await page.evaluate(() => window.__sdk.playing)).toBe(false)
    await expect(notice(page)).toHaveCount(0)
    host.close()
  })

  test('a stop that doesn’t take is named, and logged', async ({ context }) => {
    const { code, host, page } = await hostRound(context)
    await soundOnALongRung(host, page)

    // The pause names its device in the query string, so the pattern must allow one.
    await context.route('https://api.spotify.com/v1/me/player/pause?*', (route) => route.fulfill({ status: 502, body: '' }))
    await pause(page).click()

    await expect(notice(page)).toContainText('Couldn’t stop the song')
    await expect.poll(() => playbackLines(code).some((l) => l.includes('stop-failed'))).toBe(true)
    host.close()
  })

  test('Play after a reload picks the song up where the clock stopped', async ({ context }) => {
    const { host, page } = await hostRound(context)
    await soundOnALongRung(host, page)
    await page.waitForTimeout(1200)
    await pause(page).click()
    await until(() => host.view.round?.clip.status === 'paused', 'the pause')
    const pausedAt = host.view.round!.clip.elapsedMs
    expect(pausedAt).toBeGreaterThan(800)

    const positions: number[] = []
    await context.route('https://api.spotify.com/v1/me/player/play**', (route) => {
      const body = route.request().postData()
      if (body) positions.push((JSON.parse(body) as { position_ms?: number }).position_ms ?? 0)
      return route.fallback()
    })
    await page.reload()
    await expect(play(page)).toBeEnabled()
    await page.evaluate(() => {
      window.__sdk.playing = true
    })
    await play(page).click()

    // The regression: a remounted page started the song from 0 while the
    // countdown carried on from where it had stopped.
    await expect.poll(() => positions.length).toBeGreaterThan(0)
    expect(positions[0]).toBeGreaterThan(pausedAt / 2)
    host.close()
  })

  test('the start and end reports name the take they belong to', async ({ context }) => {
    const sent: string[] = []
    context.on('page', (p) => p.on('websocket', (ws) => ws.on('framesent', (frame) => sent.push(String(frame.payload)))))
    const { host, page } = await hostRound(context)
    await page.evaluate(() => {
      window.__sdk.playing = true
    })
    await play(page).click()

    const report = (t: string) => sent.map((f) => JSON.parse(f) as { t: string }).find((m) => m.t === t)
    await expect.poll(() => report('clipStarted')).toMatchObject({ index: 0, stage: 0, take: 0 })
    await expect.poll(() => report('clipEnded'), { timeout: 8000 }).toMatchObject({ index: 0, stage: 0, take: 0 })
    host.close()
  })
})

test.describe('hosting from a phone', () => {
  const phone = devices['Pixel 7']
  test.use({
    userAgent: phone.userAgent,
    viewport: phone.viewport,
    deviceScaleFactor: phone.deviceScaleFactor,
    isMobile: phone.isMobile,
    hasTouch: phone.hasTouch,
  })

  test('is told plainly that Spotify only plays in a desktop browser', async ({ context }) => {
    const { code, host } = await roundReady(context)
    const page = await openHost(context, code, host)

    await expect(page.getByText('Spotify only plays in a desktop browser.')).toBeVisible()
    // Nothing was attempted that could only fail obscurely: the SDK never loaded.
    expect(await page.evaluate(() => 'Spotify' in window)).toBe(false)
    host.close()
  })
})

test.describe('picking the music', () => {
  /** The host screen on the genre browse, with Spotify stood in. */
  async function picking(context: BrowserContext) {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'nominateGenres', genreIds: [] })
    await until(() => host.view.phase === 'genre', 'the genres')
    const spotify = await fakeSpotify(context)
    const page = await openHost(context, code, host)
    return { host, spotify, page }
  }

  const toDecade = async (page: Page) => {
    await page.getByRole('button', { name: 'Decade' }).click()
    await page.getByRole('button', { name: '1980s' }).click()
    await expect(page.locator('.eyebrow').filter({ hasText: /^📅 1980s$/ })).toBeVisible()
  }

  test('clearing a refinement clears it', async ({ context }) => {
    const { host, page } = await picking(context)
    await toDecade(page)

    await page.getByRole('button', { name: '+ Genre' }).click()
    await expect(page.getByRole('button', { name: '+ Genre' })).toHaveAttribute('aria-expanded', 'true')
    await page.getByRole('button', { name: 'Britpop' }).click()
    const clear = page.getByRole('button', { name: /^clear “/ })
    await expect(clear).toHaveText('clear “Britpop”')

    await clear.click()
    // The regression: an empty option still counted, leaving a `clear “”` behind.
    await expect(clear).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Shuffle 1980s/ })).toBeVisible()
    host.close()
  })

  test('the song count says which one is chosen', async ({ context }) => {
    const { host, page } = await picking(context)
    await toDecade(page)
    const count = (n: number) => page.getByRole('group', { name: 'How many songs' }).getByRole('button', { name: String(n), exact: true })

    await expect(count(20)).toHaveAttribute('aria-pressed', 'true')
    await count(30).click()
    await expect(count(30)).toHaveAttribute('aria-pressed', 'true')
    await expect(count(20)).toHaveAttribute('aria-pressed', 'false')
    host.close()
  })

  test('a search that couldn’t reach Spotify says so, rather than that nothing came back', async ({ context }) => {
    const { host, page } = await picking(context)
    await context.route('https://api.spotify.com/v1/search**', (route) => route.fulfill({ status: 503, body: '' }))

    await page.getByRole('textbox', { name: 'Search Spotify for playlists' }).fill('yacht rock')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByText('Couldn’t reach Spotify, so that search didn’t happen.')).toBeVisible()
    await expect(page.getByText('Nothing came back for that')).toHaveCount(0)

    // Spotify answers again, and has nothing: that is a different message.
    await context.unroute('https://api.spotify.com/v1/search**')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('Nothing came back for that.')).toBeVisible()
    await expect(page.getByText('Couldn’t reach Spotify')).toHaveCount(0)
    host.close()
  })

  test('the browse keeps its place when a queue build fails', async ({ context }) => {
    const { host, page } = await picking(context)
    await toDecade(page)

    // The stand-in has no songs for a decade, so the build fails and the room
    // comes back to the genres — remounting the picker.
    await page.getByRole('button', { name: /Shuffle 1980s/ }).click()
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await until(() => host.view.phase === 'genre' && Boolean(host.view.error), 'the build to fail')

    await expect(page.locator('.eyebrow').filter({ hasText: /^📅 1980s$/ })).toBeVisible()
    // The card itself — the pick survives too, so its Play button also names it.
    await expect(page.locator('.choice__face').filter({ hasText: /Shuffle 1980s/ })).toBeVisible()
    host.close()
  })
})

test.describe('the hint, on billing', () => {
  test('leaves the film and the featured artist out of the title', async ({ context }) => {
    const { host, page } = await hostRound(
      context,
      tracks(20, () => ({ name: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Arijit Singh' })),
    )
    const title = page.locator('.hint__title')

    await page.getByRole('button', { name: 'Hint' }).click()
    await expect(title).toHaveText('___ __ __')
    await expect(page.locator('.hint')).toContainText('7 letters')

    await page.getByRole('button', { name: 'Everything' }).click()
    await expect(title).toHaveText('Tum Hi Ho')
    host.close()
  })
})
