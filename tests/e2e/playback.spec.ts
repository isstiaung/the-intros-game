import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { connect, createRoom, fakeSpotify, notice, openHost, playbackLines, startRound, tracks, until } from './helpers'

const play = (page: Page) => page.getByRole('button', { name: '▶ Play', exact: true })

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
