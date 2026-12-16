/**
 * The landing page and its waitlist. Everything except /api/* is a static
 * file from public/; the Worker only runs for the API.
 *
 * The list keeps an email address, which phone it is for and the date, and
 * nothing else. The form never sends email, so it can't be used to send mail
 * to strangers.
 */

interface Env {
  ASSETS: Fetcher
  DB: D1Database
  WAITLIST_LIMIT?: RateLimit
  TURNSTILE_SITEKEY: string
  TURNSTILE_SECRET: string
}

const PLATFORMS = new Set(['android', 'iphone'])
const EMAIL_MAX = 254
const BODY_MAX = 4096
// Deliberately loose: one @, something on each side, a dot in the domain.
// Stricter patterns reject real addresses; a typo only costs that person.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * What a budget is counted against. An IPv6 connection is usually handed a
 * whole /64 and can take a fresh address from it for every request, so
 * counting single addresses would give one phone a budget per request.
 */
export function budgetKey(ip: string): string {
  if (!ip.includes(':')) return ip
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1)
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
}

/** Cloudflare sets the address header at the edge; locally it is absent and nothing is budgeted. */
async function overBudget(request: Request, env: Env): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip')
  if (!ip || !env.WAITLIST_LIMIT) return false
  const { success } = await env.WAITLIST_LIMIT.limit({ key: budgetKey(ip) })
  return !success
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get('content-length') ?? '0')
  if (length > BODY_MAX) return null
  const text = await request.text()
  if (text.length > BODY_MAX) return null
  try {
    const body: unknown = JSON.parse(text)
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function cleanEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return email.length <= EMAIL_MAX && EMAIL.test(email) ? email : null
}

async function humanCheck(token: unknown, request: Request, env: Env): Promise<boolean> {
  if (typeof token !== 'string' || !token || token.length > 2048) return false
  const form = new FormData()
  form.append('secret', env.TURNSTILE_SECRET)
  form.append('response', token)
  const ip = request.headers.get('cf-connecting-ip')
  if (ip) form.append('remoteip', ip)
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })
    const outcome = (await res.json()) as { success?: boolean }
    return outcome.success === true
  } catch {
    return false
  }
}

async function join(request: Request, env: Env): Promise<Response> {
  if (await overBudget(request, env)) return json({ error: 'Too many tries from this connection. Give it a minute.' }, 429)
  const body = await readBody(request)
  if (!body) return json({ error: 'That did not come through. Try again.' }, 400)
  const email = cleanEmail(body.email)
  if (!email) return json({ error: 'That email address does not look right.' }, 400)
  const platform = typeof body.platform === 'string' && PLATFORMS.has(body.platform) ? body.platform : null
  if (!platform) return json({ error: 'Pick Android or iPhone.' }, 400)
  if (!(await humanCheck(body.token, request, env))) {
    return json({ error: 'The check that you are a person did not pass. Try again.' }, 403)
  }
  // Joining twice only updates the phone, and the answer is the same either
  // way, so the form can't be used to find out who is on the list.
  await env.DB.prepare(
    `INSERT INTO waitlist (email, platform, joined_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (email) DO UPDATE SET platform = excluded.platform`,
  )
    .bind(email, platform, new Date().toISOString())
    .run()
  return json({ ok: true })
}

async function leave(request: Request, env: Env): Promise<Response> {
  if (await overBudget(request, env)) return json({ error: 'Too many tries from this connection. Give it a minute.' }, 429)
  const body = await readBody(request)
  if (!body) return json({ error: 'That did not come through. Try again.' }, 400)
  const email = cleanEmail(body.email)
  if (!email) return json({ error: 'That email address does not look right.' }, 400)
  await env.DB.prepare('DELETE FROM waitlist WHERE email = ?1').bind(email).run()
  return json({ ok: true })
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url)
    const method = request.method

    if (pathname === '/api/config' && method === 'GET') return json({ sitekey: env.TURNSTILE_SITEKEY })
    if (pathname === '/api/waitlist' && method === 'POST') return join(request, env)
    if (pathname === '/api/waitlist/remove' && method === 'POST') return leave(request, env)
    if (pathname.startsWith('/api/')) return json({ error: 'Not found.' }, 404)
    return env.ASSETS.fetch(request)
  },
} satisfies ExportedHandler<Env>
