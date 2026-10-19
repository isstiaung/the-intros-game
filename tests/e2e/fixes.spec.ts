import { expect, test } from '@playwright/test'
import { BASE, connect, createRoom, startRound, statesSeen, sync, until } from './helpers'

test.describe('seats that must not exist', () => {
  test('a socket saying hello again keeps its one seat, and costs the room nothing', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    await sync(host)
    const seen = statesSeen(host)
    for (let i = 0; i < 20; i++) guest.send({ t: 'hello', playerId: null, secret: null, name: `Ghost ${i}`, asHost: false })
    await sync(guest)
    await sync(host)
    expect(host.view.players).toHaveLength(2)
    // Only the socket that asked hears back: who it is, and the room as it was.
    expect(statesSeen(host)).toBe(seen)
    expect(guest.frames.filter((f) => f.startsWith('{"t":"identity"'))).toHaveLength(21)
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

  test('connecting to a room is budgeted per address too, far more generously', async () => {
    test.setTimeout(60_000)
    const code = await createRoom()
    const from = (ip: string) => ({ headers: { 'cf-connecting-ip': ip } })
    const statuses: number[] = []
    for (let i = 0; i < 241; i++) statuses.push((await fetch(`${BASE}/ws/${code}`, from('203.0.113.20'))).status)
    // None of these is a socket, so each is turned away, but each counts.
    expect(statuses.slice(0, 240).every((s) => s === 426)).toBe(true)
    expect(statuses[240]).toBe(429)
    expect((await fetch(`${BASE}/ws/${code}`, from('203.0.113.21'))).status).toBe(426)
  })

  test('an IPv6 address shares its budget with the rest of its /64', async () => {
    test.setTimeout(60_000)
    const block = Math.floor(Math.random() * 0xffff).toString(16)
    const lookup = (ip: string) => fetch(`${BASE}/api/room?code=ZZZZ`, { headers: { 'cf-connecting-ip': ip } })
    for (let i = 1; i <= 60; i++) expect((await lookup(`2001:db8:${block}:1::${i.toString(16)}`)).status).toBe(200)
    // A fresh address from the same /64, written out longhand, is still the same budget.
    expect((await lookup(`2001:0db8:${block}:0001:ffff:1:2:3`)).status).toBe(429)
    // The next /64 along is somebody else.
    expect((await lookup(`2001:db8:${block}:2::1`)).status).toBe(200)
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
  test('one winner per song, and a double-tapped dock counts once', async () => {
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
    expect(host.view.round?.misses).toEqual({ [priya.id]: 1 })
    expect(host.view.phase).toBe('reveal')
    host.close()
  })

  test('two docks more than a moment apart are two wrong guesses', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'addRoster', name: 'Priya' })
    await startRound(host)
    const priya = host.view.players.find((p) => p.name === 'Priya')!

    host.send({ t: 'dock', playerId: priya.id })
    await sync(host)
    await new Promise((r) => setTimeout(r, 1300))
    host.send({ t: 'dock', playerId: priya.id })
    await sync(host)
    expect(host.view.players.find((p) => p.id === priya.id)?.score).toBe(-10)
    expect(host.view.round?.misses).toEqual({ [priya.id]: 2 })
    expect(host.view.phase).toBe('round')
    host.close()
  })

  test('a player docked for a wrong guess can still be awarded the song', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'addRoster', name: 'Priya' })
    await startRound(host)
    const priya = host.view.players.find((p) => p.name === 'Priya')!

    host.send({ t: 'dock', playerId: priya.id })
    host.send({ t: 'award', playerId: priya.id })
    await sync(host)
    expect(host.view.players.find((p) => p.id === priya.id)?.score).toBe(10)
    expect(host.view.round).toMatchObject({ winnerId: priya.id, misses: { [priya.id]: 1 } })
    expect(host.view.phase).toBe('reveal')
    host.close()
  })

  test('two pending buzzes judged Right pay out once', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const alice = await connect(code, { name: 'Alice' })
    const bob = await connect(code, { name: 'Bob' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    await startRound(host)

    // Alice buzzes, the host resumes without judging, then Bob buzzes too.
    host.send({ t: 'play' })
    await until(() => alice.view.round?.clip.status === 'playing', 'play')
    alice.send({ t: 'buzz' })
    await until(() => host.view.round?.clip.status === 'paused', 'the first buzz')
    host.send({ t: 'play' })
    await until(() => bob.view.round?.clip.status === 'playing', 'resume')
    bob.send({ t: 'buzz' })
    await until(() => host.view.round?.buzzes.length === 2, 'the second buzz')

    host.send({ t: 'judge', playerId: alice.id, correct: true })
    host.send({ t: 'judge', playerId: bob.id, correct: true })
    await sync(host)
    expect(host.view.players.find((p) => p.id === alice.id)?.score).toBe(15)
    expect(host.view.players.find((p) => p.id === bob.id)?.score).toBe(0)
    expect(host.view.round?.winnerId).toBe(alice.id)
    host.close()
    alice.close()
    bob.close()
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

  test('a report about an earlier take changes nothing', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    await startRound(host)

    host.send({ t: 'play' })
    host.send({ t: 'replay' })
    host.send({ t: 'play' })
    await until(() => host.view.round?.take === 1 && host.view.round.clip.status === 'playing', 'the second take')
    // The first take's end, landing once the second is already playing.
    host.send({ t: 'clipEnded', index: 0, stage: 0, take: 0 })
    await sync(host)
    expect(host.view.round?.clip.status).toBe('playing')
    host.send({ t: 'clipEnded', index: 0, stage: 0, take: 1 })
    await until(() => host.view.round?.clip.status === 'ended', 'the end of this take')

    // And a start report from the rung below must not start this rung's clock.
    host.send({ t: 'extend', from: 0 })
    host.send({ t: 'play', awaitSound: true })
    await until(() => host.view.round?.stage === 1 && host.view.round.clip.status === 'playing', 'the next rung')
    host.send({ t: 'clipStarted', index: 0, stage: 0, take: 1 })
    await sync(host)
    expect(host.view.round?.clip.starting).toBe(true)
    host.send({ t: 'clipStarted', index: 0, stage: 1, take: 0 })
    await until(() => host.view.round?.clip.starting === undefined, 'the first note')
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

test.describe('wrong guesses', () => {
  test('cost five each time but never the song: wrong twice, right on the third go', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const alice = await connect(code, { name: 'Alice' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    await startRound(host)

    const pending = () => host.view.round?.buzzes.some((b) => b.verdict === 'pending') ?? false
    for (const correct of [false, false, true]) {
      host.send({ t: 'play' })
      await until(() => host.view.round?.clip.status === 'playing', 'play')
      alice.send({ t: 'buzz' })
      await until(pending, 'the buzz')
      host.send({ t: 'judge', playerId: alice.id, correct })
      await until(() => !pending(), 'the verdict')
    }
    expect(host.view.round).toMatchObject({ winnerId: alice.id, misses: { [alice.id]: 2 } })
    expect(host.view.players.find((p) => p.id === alice.id)?.score).toBe(5)
    expect(host.view.phase).toBe('reveal')
    host.close()
    alice.close()
  })
})

test.describe('claiming a seat mid-round', () => {
  test('carries a pending buzz with it, and the seat can still win after a miss', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'setMode', mode: 'buzzers' })
    host.send({ t: 'addRoster', name: 'Dave' })
    const phone = await connect(code, { name: 'Davey' })
    await startRound(host)
    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play')
    phone.send({ t: 'buzz' })
    await until(() => host.view.round?.buzzes.length === 1, 'the buzz')

    const dave = host.view.players.find((p) => p.name === 'Dave')!
    phone.send({ t: 'claim', playerId: dave.id })
    await until(() => phone.id === dave.id && host.view.round?.buzzes[0]?.playerId === dave.id, 'the buzz to follow')
    host.send({ t: 'judge', playerId: dave.id, correct: false })
    await until(() => host.view.round?.misses[dave.id] === 1, 'the miss')

    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play again')
    phone.send({ t: 'buzz' })
    await until(() => host.view.round?.buzzes.length === 2, 'the second buzz')
    host.send({ t: 'judge', playerId: dave.id, correct: true })
    await until(() => host.view.round?.winnerId === dave.id, 'the win')
    expect(host.view.players.find((p) => p.id === dave.id)?.score).toBe(10)
    expect(host.view.players.some((p) => p.name === 'Davey')).toBe(false)
    host.close()
    phone.close()
  })

  test('carries the misses with it', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'addRoster', name: 'Dave' })
    const phone = await connect(code, { name: 'Davey' })
    await startRound(host)

    // Five for a song at fifteen seconds, then five off on the next: a seat
    // back on nothing, so still free to claim, with a miss against this song.
    host.send({ t: 'setStage', stage: 3 })
    host.send({ t: 'award', playerId: phone.id })
    host.send({ t: 'next', index: 0 })
    host.send({ t: 'dock', playerId: phone.id })
    await until(() => host.view.round?.misses[phone.id] === 1, 'the miss')
    expect(host.view.players.find((p) => p.id === phone.id)?.score).toBe(0)

    const dave = host.view.players.find((p) => p.name === 'Dave')!
    phone.send({ t: 'claim', playerId: dave.id })
    await until(() => phone.id === dave.id && host.view.round?.misses[dave.id] === 1, 'the miss to follow')
    expect(host.view.round?.misses).toEqual({ [dave.id]: 1 })
    host.close()
    phone.close()
  })
})

test.describe('messages that cost the room nothing', () => {
  test('one that changes nothing is pushed to nobody', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guest = await connect(code, { name: 'Guest' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    host.send({ t: 'nominateGenres', genreIds: ['britpop', 'grunge'] })
    await until(() => guest.view.genreOptions.length === 2, 'the options')
    guest.send({ t: 'vote', genreId: 'britpop' })
    await until(() => host.view.voteCounts.britpop === 1, 'the vote')
    await sync(guest)
    await sync(host)

    const seen = [statesSeen(host), statesSeen(guest)]
    for (let i = 0; i < 10; i++) guest.send({ t: 'vote', genreId: 'britpop' })
    host.send({ t: 'setMode', mode: 'buzzers' })
    host.send({ t: 'clipEnded' })
    host.send({ t: 'removePlayer', playerId: 'nobody' })
    await sync(guest)
    await sync(host)
    expect([statesSeen(host), statesSeen(guest)]).toEqual(seen)
    expect(host.view.voteCounts.britpop).toBe(1)
    host.close()
    guest.close()
  })

  test('a socket flooding the room is cut off, and nobody else is', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const flood = await connect(code, { name: 'Flood' })
    for (let i = 0; i < 3000; i++) flood.send({ t: 'ping', sent: i })
    await sync(host)
    await new Promise((r) => setTimeout(r, 1500))
    const answered = flood.pongs.filter((sent) => sent < 3000).length
    expect(answered).toBeGreaterThan(40)
    expect(answered).toBeLessThan(200)
    // The budget refills, so once it calms down the socket is heard again.
    await sync(flood)
    host.close()
    flood.close()
  })
})
