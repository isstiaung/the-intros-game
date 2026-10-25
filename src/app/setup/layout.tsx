import { notFound } from 'next/navigation'

/**
 * Switched off for now: nothing links here, and the page answers 404. The page
 * itself is kept, for when hosts are pointed at their own Spotify apps again.
 */
export default function SetupLayout(): never {
  notFound()
}
