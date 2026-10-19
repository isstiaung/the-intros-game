import { expect, test } from '@playwright/test'
import { MAX_PLAYERS, ROOM_CLOSE } from '../../src/game/rules'
import { type Client, connect, createRoom, refused, startRound, sync, tracks, until } from './helpers'

test.describe('seats', () => {
  test("an id seen on screen cannot take the host's seat or anyone else's", async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const alice = await connect(code, { name: 'Alice' })
    const mallory = await connect(code, { name: 'Mallory' })
    await sync(mallory)

    expect(host.secret).toMatch(/^[0-9a-f]{64}$/)
    expect([...alice.frames, ...mallory.frames].join('\n')).not.toContain(host.secret)
    expect(mallory.frames.join('\n')).not.toContain(alice.secret)

    // The host's id and name together win nothing but a request for another name.
    const hostId = mallory.view.hostId
    expect(await refused(code, { name: 'Host', playerId: hostId })).toMatchObject({ code: 'name-taken' })
    const posing = await connect(code, { name: 'Poser', playerId: hostId })
    const guessing = await connect(code, { name: 'Guesser', playerId: hostId, secret: '0'.repeat(64) })
    expect(posing.isHost).toBe(false)
    expect(posing.id).not.toBe(hostId)
    expect(guessing.isHost).toBe(false)

    posing.sendRaw({ t: 'endGame' })
    guessing.sendRaw({ t: 'endGame' })
    await sync(posing)
    await sync(guessing)
    await sync(host)
    expect(host.view.phase).not.toBe('finished')

    const aliceId = mallory.view.players.find((p) => p.name === 'Alice')!.id
    const thief = await connect(code, { name: 'Thief', playerId: aliceId })
    expect(thief.id).not.toBe(aliceId)

    host.close()
    const back = await connect(code, { name: 'Host', asHost: true, playerId: host.id, secret: host.secret })
    expect(back).toMatchObject({ isHost: true, id: host.id })
    for (const c of [back, alice, mallory, posing, guessing, thief]) c.close()
  })

  test('claiming a One Phone name makes the phone that seat, so it can score and come back', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'addRoster', name: 'Dave' })
    await until(() => host.view.players.some((p) => p.name === 'Dave'), 'Dave on the roster')
    const daveId = host.view.players.find((p) => p.name === 'Dave')!.id
    host.send({ t: 'setMode', mode: 'buzzers' })

    const phone = await connect(code, { name: 'Dave phone' })
    phone.send({ t: 'claim', playerId: daveId })
    await until(() => phone.id === daveId && phone.view.you.id === daveId, 'the phone to become Dave')

    await startRound(host, tracks(10))
    host.send({ t: 'play' })
    await until(() => host.view.round?.clip.status === 'playing', 'play')
    phone.send({ t: 'buzz' })
    await until(() => host.view.round?.buzzes[0]?.playerId === daveId, "Dave's buzz")
    host.send({ t: 'judge', playerId: daveId, correct: true })
    await until(() => host.view.players.find((p) => p.id === daveId)?.score === 15, 'Dave to score')

    const { secret } = phone
    phone.close()
    const again = await connect(code, { name: 'Dave phone', playerId: daveId, secret })
    expect(again.id).toBe(daveId)
    host.close()
    again.close()
  })

  test('a phone gets one claim, and a seat with points has nothing to claim with', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'addRoster', name: 'Dave' })
    host.send({ t: 'addRoster', name: 'Priya' })
    const phone = await connect(code, { name: 'Pat' })
    const sam = await connect(code, { name: 'Sam' })
    await startRound(host)
    const seat = (name: string) => host.view.players.find((p) => p.name === name)!
    host.send({ t: 'dock', playerId: sam.id })
    host.send({ t: 'award', playerId: seat('Dave').id })
    await until(() => host.view.phase === 'reveal', 'the award')

    phone.send({ t: 'claim', playerId: seat('Dave').id })
    await until(() => phone.id === seat('Dave').id, 'the phone to become Dave')
    // "I'm Priya" next used to delete Dave and hand his fifteen points to Priya.
    phone.send({ t: 'claim', playerId: seat('Priya').id })
    sam.send({ t: 'claim', playerId: seat('Priya').id })
    await sync(phone)
    await sync(sam)
    await sync(host)
    expect(phone.id).toBe(seat('Dave').id)
    expect(seat('Dave')).toMatchObject({ score: 15, claimed: true, roster: true })
    expect(seat('Priya')).toMatchObject({ score: 0, claimed: false })
    expect(seat('Sam')).toMatchObject({ id: sam.id, score: -5 })
    for (const c of [host, phone, sam]) c.close()
  })
})

test.describe('names', () => {
  test('a phone joining under a name the host typed in sits straight down in that seat', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    host.send({ t: 'addRoster', name: 'Dave' })
    await until(() => host.view.players.some((p) => p.name === 'Dave'), 'Dave on the roster')
    const daveId = host.view.players.find((p) => p.name === 'Dave')!.id

    const phone = await connect(code, { name: 'dave' })
    expect(phone.id).toBe(daveId)
    expect(phone.view.you.id).toBe(daveId)
    await until(() => host.view.players.find((p) => p.id === daveId)?.connected === true, 'Dave to show as here')
    expect(host.view.players).toHaveLength(2)
    expect(host.view.players.find((p) => p.id === daveId)).toMatchObject({ name: 'Dave', claimed: true, roster: true })

    const { secret } = phone
    phone.close()
    const again = await connect(code, { name: 'Dave', playerId: daveId, secret })
    expect(again.id).toBe(daveId)
    host.close()
    again.close()
  })

  test('a name already in the room is turned away whatever its case, and the nameless are numbered', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const alice = await connect(code, { name: 'Alice' })
    host.send({ t: 'addRoster', name: 'Dave' })
    await until(() => host.view.players.some((p) => p.name === 'Dave'), 'Dave on the roster')
    const dave = await connect(code, { name: 'Dave' })

    for (const [name, taken] of [['ALICE', 'Alice'], ['host', 'Host'], ['dave', 'Dave']]) {
      expect(await refused(code, { name })).toEqual({
        message: `Someone here is already called ${taken}. Pick another name.`,
        code: 'name-taken',
        close: ROOM_CLOSE.nameTaken,
      })
    }

    // Nor can the host type in a second one.
    host.send({ t: 'addRoster', name: 'alice' })
    const nameless = [await connect(code, { name: '' }), await connect(code, { name: '   ' })]
    await sync(host)
    expect(host.view.players.map((p) => p.name)).toEqual(['Host', 'Alice', 'Dave', 'Player', 'Player 2'])
    expect(nameless.map((c) => host.view.players.find((p) => p.id === c.id)?.name)).toEqual(['Player', 'Player 2'])
    for (const c of [host, alice, dave, ...nameless]) c.close()
  })
})

test.describe('empty seats', () => {
  test('a seat held open in another tab stays here when one tab closes', async () => {
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const alice = await connect(code, { name: 'Alice' })
    // A seat resumed by its secret is never asked for another name.
    const tab = await connect(code, { name: 'Alice', playerId: alice.id, secret: alice.secret })
    expect(tab.id).toBe(alice.id)
    const here = () => host.view.players.find((p) => p.id === alice.id)?.connected

    alice.close()
    await new Promise((r) => setTimeout(r, 500))
    await sync(host)
    expect(here()).toBe(true)
    tab.close()
    await until(() => here() === false, 'Alice to go')
    host.close()
  })

  test('a full room makes way by clearing the seat that has stood empty longest', async () => {
    test.setTimeout(60_000)
    const code = await createRoom()
    const host = await connect(code, { name: 'Host', asHost: true })
    const guests: Client[] = []
    for (let i = 1; i < MAX_PLAYERS; i++) guests.push(await connect(code, { name: `Guest ${i}` }))
    const [scorer, first, second] = guests
    const seat = (id: string) => host.view.players.find((p) => p.id === id)
    await startRound(host)
    host.send({ t: 'award', playerId: scorer.id })
    await until(() => seat(scorer.id)?.score === 15, 'the score')

    // Gone in this order: one with points, then two on nothing.
    for (const guest of [scorer, first, second]) {
      guest.close()
      await until(() => seat(guest.id)?.connected === false, 'the seat to empty')
    }

    const late = await connect(code, { name: 'Late' })
    await until(() => Boolean(seat(late.id)), 'the newcomer')
    expect(seat(first.id)).toBeUndefined()
    expect(seat(second.id)).toBeDefined()

    const later = await connect(code, { name: 'Later' })
    await until(() => Boolean(seat(later.id)), 'the next newcomer')
    expect(seat(second.id)).toBeUndefined()

    // The only empty seat left has points on it, and points are never cleared away.
    expect(await refused(code, { name: 'Latest' })).toMatchObject({ message: 'This room is full.', close: ROOM_CLOSE.full })
    expect(seat(scorer.id)).toMatchObject({ score: 15, connected: false })
    for (const c of [host, ...guests.slice(3), late, later]) c.close()
  })
})
