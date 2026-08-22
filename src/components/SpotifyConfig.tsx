'use client'

import { setClientId } from '@/lib/spotify'

/**
 * Carries the Spotify client ID from the server render into the browser.
 *
 * Assigning during render rather than in an effect guarantees the value is in
 * place before any child's effects run — `useSpotify` refreshes tokens on mount
 * and needs it immediately.
 */
export function SpotifyConfig({ clientId }: { clientId: string }) {
  setClientId(clientId)
  return null
}
