import { expect, test } from '@playwright/test'
import { connect, createRoom, playbackLines, startRound, sync, tracks, until, workerLog } from './helpers'
import { GUEST_MESSAGES } from '../../src/game/rules'
import type { ClientMessage } from '../../src/game/types'

/** Every message type the protocol has, so the host-only check covers all of them. */
const EVERY_TYPE: ClientMessage['t'][] = [
  'hello', 'ping', 'setMode', 'addRoster', 'claim', 'removePlayer', 'nominateGenres', 'vote', 'closeVote',
  'chooseGenre', 'setRoundCount', 'start', 'setQueue', 'queueFailed', 'play', 'pause', 'clipEnded', 'clipStarted',
  'diag', 'extend', 'replay', 'setStage', 'buzz', 'judge', 'award', 'dock', 'reveal', 'next', 'backToGenre',
  'endGame', 'restart',
]

test.describe('the ladder', () => {
  test('replay re-cues the same rung and extend moves up it', async () => {
    const host = await connect(await createRoom(), { name: 'Host', asHost: true })
    await startRound(host)
    expect(host.view.round?.take).toBe(0)

    host.send({ t: 'play' })
    host.send({ t: 'clipEnded' })
    await until(() => host.view.round?.clip.status === 'ended', 'the clip to end')

    host.send({ t: 'replay' })
    await until(() => host.view.round?.take === 1, 'the replay')
    expect(host.view.round).toMatchObject({ stage: 0, clip: { status: 'cued', limitMs: 3000 } })

    host.send({ t: 'extend' })
    await until(() => host.view.round?.stage === 1, 'the next rung')
    expect(host.view.round).toMatchObject({ take: 0, clip: { limitMs: 5000 } })
    host.close()
  })

  test('rungs can be skipped forward but never back or past the end', async () => {
    const host = await connect(await createRoom(), { name: 'Host', asHost: true })
    await startRound(host)

    host.send({ t: 'setStage', stage: 2 })
    await until(() => host.view.round?.stage === 2, 'the skip to 10s')
    expect(host.view.round?.clip).toMatchObject({ status: 'cued', limitMs: 10_000 })

    host.send({ t: 'setStage', stage: 1 })
    host.send({ t: 'setStage', stage: 99 })
    await sync(host)
    expect(host.view.round?.stage).toBe(2)

    host.send({ t: 'setStage', stage: 4 })
    await until(() => host.view.round?.stage === 4, 'the last rung')
    expect(host.view.round?.clip.limitMs).toBe(30_000)
    host.close()
  })
})

test.describe('the clock', () => {
  test('re-stamps to the moment audio actually starts', async () => {
    const host = await connect(await createRoom(), { name: 'Host', asHost: true })
    await startRound(host)
    host.send({ t: 'play', awaitSound: true })
    await until(() => host.view.round?.clip.status === 'playing', 'play')
    const stamped = host.view.round!.clip.since
    expect(host.view.round!.clip.starting).toBe(true)

    await new Promise((r) => setTimeout(r, 800))
    host.send({ t: 'clipStarted' })
    await until(() => host.view.round!.clip.since !== stamped, 'the re-stamp')
    expect(host.view.round!.clip.since - stamped).toBeGreaterThan(300)
    expect(host.view.round!.clip.elapsedMs).toBe(0)
    expect(host.view.round!.clip.starting).toBeUndefined()

    // A repeated report, as after a dropped socket, must not rewind a running clock.
    const running = host.view.round!.clip.since
    await new Promise((r) => setTimeout(r, 300))
    host.send({ t: 'clipStarted' })
    await sync(host)
    expect(host.view.round!.clip.since).toBe(running)
    host.close()
  })

  test('holds the clock and the buzzers until the first note', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    await startRound(host)
    host.send({ t: 'play', awaitSound: true })
    await until(() => guest.view.round?.clip.status === 'playing', 'play')

    // Silence, however long, spends none of the clue and opens no buzzer.
    await new Promise((r) => setTimeout(r, 400))
    guest.send({ t: 'buzz' })
    await sync(guest)
    expect(host.view.round!.buzzes).toEqual([])

    // A pause before any sound banks nothing.
    host.send({ t: 'pause' })
    await until(() => host.view.round?.clip.status === 'paused', 'pause')
    expect(host.view.round!.clip.elapsedMs).toBe(0)
    expect(host.view.round!.clip.starting).toBeUndefined()

    host.send({ t: 'play', awaitSound: true })
    await until(() => host.view.round?.clip.status === 'playing', 'play again')
    host.send({ t: 'clipStarted' })
    await until(() => host.view.round?.clip.starting === undefined, 'the first note')
    guest.send({ t: 'buzz' })
    await until(() => host.view.round!.buzzes.length === 1, 'the buzz')
    host.close()
    guest.close()
  })

  test('ignores a late start report once a clip has resumed', async () => {
    const host = await connect(await createRoom(), { name: 'Host', asHost: true })
    await startRound(host)
    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play')
    await new Promise((r) => setTimeout(r, 200))
    host.send({ t: 'pause' })
    await until(() => host.view.round?.clip.status === 'paused', 'pause')
    const banked = host.view.round!.clip.elapsedMs
    expect(banked).toBeGreaterThan(0)

    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'resume')
    const since = host.view.round!.clip.since
    host.send({ t: 'clipStarted' })
    await sync(host)
    expect(host.view.round!.clip).toMatchObject({ since, elapsedMs: banked })
    host.close()
  })
})

test.describe('stopping a game', () => {
  test('different music and finishing early keep scores; restart wipes them', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const alice = await connect(code, { name: 'Alice' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    await startRound(host)

    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play')
    alice.send({ t: 'buzz' })
    await until(() => host.view.round?.buzzes.length === 1, 'the buzz')
    host.send({ t: 'judge', playerId: alice.id, correct: true })
    const score = () => host.view.players.find((p) => p.id === alice.id)?.score
    await until(() => score() === 15, 'the score')

    host.send({ t: 'backToGenre' })
    await until(() => host.view.phase === 'genre', 'genre picking')
    expect(score()).toBe(15)
    expect(host.view).toMatchObject({ round: null, chosenGenre: null })
    await until(() => alice.view.phase === 'genre', 'players to be told')

    await startRound(host)
    host.send({ t: 'endGame' })
    await until(() => host.view.phase === 'finished', 'the finish')
    expect(score()).toBe(15)

    host.send({ t: 'restart' })
    await until(() => host.view.phase === 'lobby', 'the lobby')
    expect(score()).toBe(0)
    expect(host.view.players).toHaveLength(2)
    host.close()
    alice.close()
  })
})

test.describe('guests cannot run the game', () => {
  test('host-only actions from a guest change nothing', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    await startRound(host)
    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play')

    // Plausible payloads for each, so a handler that checks its arguments
    // before its sender is still exercised.
    const payload: Partial<Record<ClientMessage['t'], object>> = {
      setMode: { mode: 'buzzers' },
      addRoster: { name: 'Intruder' },
      removePlayer: { playerId: host.id },
      nominateGenres: { genreIds: ['grunge'] },
      chooseGenre: { option: { id: 'grunge', label: 'Grunge', emoji: '🎸' } },
      setRoundCount: { count: 5 },
      setQueue: { tracks: tracks(5) },
      queueFailed: { reason: 'nope' },
      diag: { event: 'x', detail: {} },
      setStage: { stage: 4 },
      judge: { playerId: guest.id, correct: true },
      award: { playerId: guest.id },
      dock: { playerId: host.id },
    }
    const hostOnly = EVERY_TYPE.filter((t) => !GUEST_MESSAGES.has(t))
    expect(hostOnly.length).toBeGreaterThan(20)
    for (const t of hostOnly) guest.sendRaw({ t, ...(payload[t] ?? {}) })
    await sync(guest)
    await sync(host)

    expect(host.view.phase).toBe('round')
    expect(host.view.mode).toBe('one-phone')
    expect(host.view.round).toMatchObject({ index: 0, stage: 0, take: 0, clip: { status: 'playing' } })
    expect(host.view.players.map((p) => p.id).sort()).toEqual([host.id, guest.id].sort())
    expect(host.view.players.find((p) => p.id === guest.id)?.score).toBe(0)
    expect(host.view.players.find((p) => p.id === host.id)?.score).toBe(0)
    host.close()
    guest.close()
  })
})

test.describe('game length', () => {
  test('defaults to 20, is clamped, locks mid-round, and shortens for a thin queue', async () => {
    const host = await connect(await createRoom(), { name: 'Host', asHost: true })
    expect(host.view.roundCount).toBe(20)
    host.send({ t: 'setRoundCount', count: 500 })
    await until(() => host.view.roundCount === 50, 'the ceiling')
    host.send({ t: 'setRoundCount', count: 1 })
    await until(() => host.view.roundCount === 5, 'the floor')
    host.send({ t: 'setRoundCount', count: 10 })
    await until(() => host.view.roundCount === 10, 'ten songs')

    await startRound(host, tracks(50))
    expect(host.view.totalRounds).toBe(10)
    host.send({ t: 'setRoundCount', count: 30 })
    await sync(host)
    expect(host.view.roundCount).toBe(10)

    host.send({ t: 'backToGenre' })
    await until(() => host.view.phase === 'genre', 'genre picking')
    host.send({ t: 'setRoundCount', count: 30 })
    await until(() => host.view.roundCount === 30, 'thirty songs')
    await startRound(host, tracks(12))
    expect(host.view.totalRounds).toBe(12)
    host.close()
  })
})

test.describe('playback diagnostics', () => {
  test('only the host can log, entries are sanitised, and each room is rate limited', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    const tag = Math.random().toString(36).slice(2, 8)

    guest.sendRaw({ t: 'diag', event: `guest-${tag}`, detail: { status: 1 } })
    host.sendRaw({ t: 'diag', event: `host-${tag}`, detail: { status: 2, nested: { bad: true }, long: 'x'.repeat(500) } })
    await expect.poll(() => playbackLines(code).some((l) => l.includes(`host-${tag}`))).toBe(true)

    const line = playbackLines(code).find((l) => l.includes(`host-${tag}`))!
    expect(line).not.toContain('nested')
    expect(line).not.toContain('x'.repeat(161))
    expect(workerLog()).not.toContain(`guest-${tag}`)

    const flooded = await createRoom()
    const flooder = await connect(flooded, { name: 'Host', asHost: true })
    for (let i = 0; i < 45; i++) flooder.sendRaw({ t: 'diag', event: 'flood', detail: { i } })
    await sync(flooder)
    await expect.poll(() => playbackLines(flooded).length).toBe(40)
    await new Promise((r) => setTimeout(r, 500))
    expect(playbackLines(flooded)).toHaveLength(40)
    for (const c of [host, guest, flooder]) c.close()
  })
})
