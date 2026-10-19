// The OpenNext-generated Next.js handler. Produced by `opennextjs-cloudflare build`,
// so it only exists after a build — `next dev` never goes through this file.
import nextHandler from '../.open-next/worker.js'

// Re-exported directly so wrangler can see the Durable Object class by static
// analysis at startup, before the entry is bundled.
export { RoomDO } from './room'

/**
 * What a budget is counted against. An IPv6 connection is usually handed a
 * whole /64 and can take a fresh address from it for every request, so
 * counting single addresses would give one phone a budget per request. IPv4,
 * and IPv4 written the IPv6 way, counts per address.
 */
function budgetKey(ip: string): string {
  if (!ip.includes(':')) return ip
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1)
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
}

/**
 * Opening a room, asking whether a code is live and connecting to one are the
 * only things a stranger can do here, so each is budgeted per address.
 * Cloudflare sets the address header itself at the edge; locally it is absent,
 * and the suite sets it by hand to exercise the budget without tripping every
 * other test. A missing binding budgets nothing rather than refusing everyone.
 */
async function overBudget(request: Request, limiter: RateLimit | undefined): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip')
  if (!ip || !limiter) return false
  const { success } = await limiter.limit({ key: budgetKey(ip) })
  return !success
}

/** /ws/<CODE> is held open by the room's Durable Object; everything else is Next. */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    const match = url.pathname.match(/^\/ws\/([A-Z0-9]{4})$/i)
    if (match) {
      // A socket tells a scanner whether a code is live as surely as a lookup
      // does, and every one wakes a room, so joining is budgeted too. Guests
      // at one party usually share an address — the same wifi — so the
      // budget is its own, and far larger than the lookup's.
      if (await overBudget(request, env.ROOM_JOIN_LIMIT)) {
        return new Response('Too many connections from this address. Wait a minute and try again.', {
          status: 429,
          headers: { 'retry-after': '60' },
        })
      }
      // Turned away here rather than in the room, so it wakes nothing.
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('expected websocket', { status: 426 })
      }
      const code = match[1].toUpperCase()
      const room = env.ROOMS.get(env.ROOMS.idFromName(code))
      return room.fetch(request)
    }

    const limiter = request.method === 'POST' ? env.ROOM_CREATE_LIMIT : env.ROOM_LOOKUP_LIMIT
    if (url.pathname === '/api/room' && (await overBudget(request, limiter))) {
      return Response.json(
        { error: 'Too many tries from this connection. Wait a minute and try again.' },
        { status: 429, headers: { 'retry-after': '60' } },
      )
    }

    return nextHandler.fetch(request, env, ctx)
  },
} satisfies ExportedHandler<Env>
