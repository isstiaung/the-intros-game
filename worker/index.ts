// The OpenNext-generated Next.js handler. Produced by `opennextjs-cloudflare build`,
// so it only exists after a build — `next dev` never goes through this file.
import nextHandler from '../.open-next/worker.js'

// Re-exported directly so wrangler can see the Durable Object class by static
// analysis at startup, before the entry is bundled.
export { RoomDO } from './room'

/**
 * Opening a room and asking whether a code is live are the only things a
 * stranger can do here, so they are budgeted per address. Cloudflare sets the
 * address header itself at the edge; locally it is absent, and the suite sets
 * it by hand to exercise the budget without tripping every other test.
 */
async function overBudget(request: Request, env: Env): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip')
  if (!ip) return false
  const limiter = request.method === 'POST' ? env.ROOM_CREATE_LIMIT : env.ROOM_LOOKUP_LIMIT
  if (!limiter) return false
  const { success } = await limiter.limit({ key: ip })
  return !success
}

/** /ws/<CODE> is held open by the room's Durable Object; everything else is Next. */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    const match = url.pathname.match(/^\/ws\/([A-Z0-9]{4})$/i)
    if (match) {
      const code = match[1].toUpperCase()
      const room = env.ROOMS.get(env.ROOMS.idFromName(code))
      return room.fetch(request)
    }

    if (url.pathname === '/api/room' && (await overBudget(request, env))) {
      return Response.json(
        { error: 'Too many tries from this connection. Wait a minute and try again.' },
        { status: 429, headers: { 'retry-after': '60' } },
      )
    }

    return nextHandler.fetch(request, env, ctx)
  },
} satisfies ExportedHandler<Env>
