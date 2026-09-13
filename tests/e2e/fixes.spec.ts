import { expect, test } from '@playwright/test'
import { connect, createRoom, startRound, sync, until } from './helpers'

test.describe('seats that must not exist', () => {
  test('a socket saying hello again keeps its one seat', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    for (let i = 0; i < 20; i++) guest.send({ t: 'hello', playerId: null, secret: null, name: `Ghost ${i}`, asHost: false })
    await sync(guest)
    await sync(host)
    expect(host.view.players).toHaveLength(2)
    host.close()
    guest.close()
  })

  test('nobody, host included, can conjure a room that was not opened through the API', async () => {
    // Local wrangler keeps rooms between runs, so the code must be one nobody has used.
    const code = Array.from({ length: 4 }, () => 'BCDFGHJKMNPQRTVWXYZ'[Math.floor(Math.random() * 19)]).join('')
    await expect(connect(code, { name: 'Lost' })).rejects.toThrow(/isn.t open/)
    await expect(connect(code, { name: 'Squatter', asHost: true })).rejects.toThrow(/isn.t open/)
    const res = await fetch(`http://127.0.0.1:8799/api/room?code=${code}`)
    expect(await res.json()).toEqual({ exists: false })
  })

  test('opening rooms and looking codes up are budgeted per address', async () => {
    test.setTimeout(60_000)
    // Cloudflare stamps this header itself at the edge; locally the suite can
    // set it, and a made-up address keeps the budget away from every other test.
    const from = (ip: string) => ({ headers: { 'cf-connecting-ip': ip } })
    const creates: number[] = []
    for (let i = 0; i < 31; i++) {
      creates.push((await fetch('http://127.0.0.1:8799/api/room', { method: 'POST', ...from('203.0.113.9') })).status)
    }
    expect(creates.slice(0, 30).every((s) => s === 200)).toBe(true)
    expect(creates[30]).toBe(429)

    const lookups: number[] = []
    for (let i = 0; i < 61; i++) {
      lookups.push((await fetch('http://127.0.0.1:8799/api/room?code=ZZZZ', from('203.0.113.10'))).status)
    }
    expect(lookups.filter((s) => s === 200)).toHaveLength(60)
    expect(lookups[60]).toBe(429)
    // The other address is unaffected.
    expect((await fetch('http://127.0.0.1:8799/api/room?code=ZZZZ', from('203.0.113.11'))).status).toBe(200)
  })

  test('a removed player is gone for good, buzzer and all', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const troll = await connect(code, { name: 'Troll' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    await startRound(host)
    host.send({ t: 'removePlayer', playerId: troll.id })
    await until(() => troll.frames.some((f) => f.includes('removed you')), 'the removal notice')
    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play')
    troll.send({ t: 'buzz' })
    await sync(host)
    expect(host.view.round?.clip.status).toBe('playing')
    expect(host.view.round?.buzzes).toEqual([])
    expect(host.view.players.map((p) => p.id)).toEqual([host.id])
    host.close()
  })
})

test.describe('taps that must not count twice', () => {
  test('one winner per song, one dock per wrong guess', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'addRoster', name: 'Dave' })
    host.send({ t: 'addRoster', name: 'Priya' })
    await startRound(host)
    const dave = host.view.players.find((p) => p.name === 'Dave')!
    const priya = host.view.players.find((p) => p.name === 'Priya')!

    host.send({ t: 'dock', playerId: priya.id })
    host.send({ t: 'dock', playerId: priya.id })
    host.send({ t: 'award', playerId: dave.id })
    host.send({ t: 'award', playerId: dave.id })
    await sync(host)
    expect(host.view.players.find((p) => p.id === dave.id)?.score).toBe(15)
    expect(host.view.players.find((p) => p.id === priya.id)?.score).toBe(-5)
    expect(host.view.phase).toBe('reveal')
    host.close()
  })

  test('a doubled Next or Give-them-more moves one step, not two', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    await startRound(host)
    host.send({ t: 'extend', from: 0 })
    host.send({ t: 'extend', from: 0 })
    await sync(host)
    expect(host.view.round?.stage).toBe(1)
    host.send({ t: 'next', index: 0 })
    host.send({ t: 'next', index: 0 })
    await sync(host)
    expect(host.view.round?.index).toBe(1)
    host.close()
  })
})

test.describe('the clip window', () => {
  test('an end report cannot kill a clip that is not running', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    await startRound(host)
    host.send({ t: 'play' })
    host.send({ t: 'pause' })
    host.send({ t: 'clipEnded' })
    await sync(host)
    expect(host.view.round?.clip.status).toBe('paused')
    host.send({ t: 'replay' })
    host.send({ t: 'clipEnded' })
    await sync(host)
    expect(host.view.round?.clip.status).toBe('cued')
    host.close()
  })

  test('the room closes the buzzers itself once the rung has run out', async () => {
    test.setTimeout(30_000)
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    await startRound(host)
    host.send({ t: 'play' })
    await until(() => guest.view.round?.clip.status === 'playing', 'play')
    // Three seconds of the first rung, and no clipEnded from a host whose tab is asleep.
    await new Promise((r) => setTimeout(r, 3300))
    guest.send({ t: 'buzz' })
    await sync(guest)
    await sync(host)
    expect(host.view.round?.clip.status).toBe('ended')
    expect(host.view.round?.buzzes).toEqual([])
    host.close()
    guest.close()
  })
})

test.describe('the genre vote', () => {
  test('a decade or a playlist can be put to the room', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    host.send({
      t: 'nominateGenres',
      options: [
        { id: 'decade:1980-1989', label: '1980s', emoji: '📼' },
        { id: 'playlist:37i9dQZF1DX4o1oenSJRJd', label: 'All Out 90s', emoji: '🎧' },
        { id: 'britpop', label: 'Britpop', emoji: '🇬🇧' },
      ],
    })
    await until(() => guest.view.genreOptions.length === 3, 'the options')
    guest.send({ t: 'vote', genreId: 'decade:1980-1989' })
    await sync(guest)
    await sync(host)
    expect(host.view.voteCounts['decade:1980-1989']).toBe(1)
    host.close()
    guest.close()
  })

  test('a late failure from an abandoned build changes nothing', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    await startRound(host)
    host.send({ t: 'queueFailed', reason: 'stale' })
    await sync(host)
    expect(host.view.phase).toBe('round')
    expect(host.view.error).toBeNull()
    host.close()
  })
})

test.describe('claiming a seat mid-round', () => {
  test('carries the lockout with it', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'setMode', mode: 'buzzers' })
    host.send({ t: 'addRoster', name: 'Dave' })
    const phone = await connect(code, { name: 'Davey' })
    await startRound(host)
    host.send({ t: 'play' })
    await until(() => phone.view.round?.clip.status === 'playing', 'play')
    phone.send({ t: 'buzz' })
    await until(() => host.view.round?.buzzes.length === 1, 'the buzz')
    host.send({ t: 'judge', playerId: phone.id, correct: false })
    await until(() => Boolean(host.view.round?.lockedOut.includes(phone.id)), 'the lockout')

    const dave = host.view.players.find((p) => p.name === 'Dave')!
    phone.send({ t: 'claim', playerId: dave.id })
    await until(() => phone.id === dave.id, 'the new identity')
    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play again')
    phone.send({ t: 'buzz' })
    await sync(phone)
    await sync(host)
    expect(host.view.round?.lockedOut).toEqual([dave.id])
    expect(host.view.round?.buzzes.filter((b) => b.verdict === 'pending')).toEqual([])
    expect(host.view.players.find((p) => p.id === dave.id)?.score).toBe(-5)
    host.close()
    phone.close()
  })
})
