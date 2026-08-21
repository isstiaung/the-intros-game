/**
 * Absolute base for canonical URLs and social images. Set NEXT_PUBLIC_SITE_URL
 * to the deployed origin; the fallback only matters for local runs.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '')

export const SITE_NAME = 'The Intros Game'

export const SITE_TAGLINE = 'Name it before the intro runs out'

export const SITE_DESCRIPTION =
  'A party music quiz for a room full of people. Play the first three seconds of a song, ' +
  'everyone shouts the answer, and the app keeps score. Free, no sign-up, and nobody needs a Spotify account.'
