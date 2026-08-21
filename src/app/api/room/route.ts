import { getCloudflareContext } from '@opennextjs/cloudflare'
import { makeRoomCode, normaliseCode } from '@/game/rules'

/** Claims an unused room code and wakes its Durable Object. */
export async function POST() {
  const { env } = getCloudflareContext()

  for (let attempt = 0; attempt < 8; attempt++) {
    const code = makeRoomCode()
    const room = env.ROOMS.get(env.ROOMS.idFromName(code))

    const taken = await room
      .fetch(`https://room/exists`)
      .then((r) => r.json() as Promise<{ exists: boolean }>)
      .then((r) => r.exists)
      .catch(() => true)

    if (taken) continue

    await room.fetch(`https://room/create?code=${code}`)
    return Response.json({ code })
  }

  return Response.json({ error: 'Could not find a free room code. Try again.' }, { status: 503 })
}

/** Checks a code before we send someone to a room that was never opened. */
export async function GET(request: Request) {
  const { env } = getCloudflareContext()
  const code = normaliseCode(new URL(request.url).searchParams.get('code') ?? '')
  if (code.length !== 4) return Response.json({ exists: false })

  const room = env.ROOMS.get(env.ROOMS.idFromName(code))
  const exists = await room
    .fetch('https://room/exists')
    .then((r) => r.json() as Promise<{ exists: boolean }>)
    .then((r) => r.exists)
    .catch(() => false)

  return Response.json({ exists })
}
