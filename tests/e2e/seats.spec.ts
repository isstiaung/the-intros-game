import { expect, test } from '@playwright/test'
import { connect, createRoom, startRound, sync, tracks, until } from './helpers'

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

    const hostId = mallory.view.hostId
    const posing = await connect(code, { name: 'Host', playerId: hostId })
    const guessing = await connect(code, { name: 'Host', playerId: hostId, secret: '0'.repeat(64) })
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
    const thief = await connect(code, { name: 'Alice', playerId: aliceId })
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
})
