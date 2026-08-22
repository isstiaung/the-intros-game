/**
 * Absolute base for canonical URLs, the sitemap and social images.
 *
 * Dashboard variables get typed by hand, so this accepts what people actually
 * enter — a bare host, a trailing slash, a stray path — and never throws during
 * the build. `metadataBase` needs a valid absolute URL, and a bad value here
 * would otherwise take the whole build down.
 */
function resolveOrigin(raw: string | undefined): string {
  const value = (raw ?? '').trim().replace(/\/+$/, '')
  if (!value) return 'http://localhost:3000'

  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`
  try {
    return new URL(candidate).origin
  } catch {
    return 'http://localhost:3000'
  }
}

export const SITE_URL = resolveOrigin(process.env.NEXT_PUBLIC_SITE_URL)

export const SITE_NAME = 'The Intros Game'

export const SITE_TAGLINE = 'Name it before the intro runs out'

export const SITE_DESCRIPTION =
  'A party music quiz for a room full of people. Play the first three seconds of a song, ' +
  'everyone shouts the answer, and the app keeps score. Free, no sign-up, and nobody needs a Spotify account.'
