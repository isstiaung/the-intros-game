// The OpenNext-generated Next.js handler. Produced by `opennextjs-cloudflare build`,
// so it only exists after a build — `next dev` never goes through this file.
import nextHandler from '../.open-next/worker.js'

// Re-exported directly so wrangler can see the Durable Object class by static
// analysis at startup, before the entry is bundled.
export { RoomDO } from './room'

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

    return nextHandler.fetch(request, env, ctx)
  },
} satisfies ExportedHandler<Env>
