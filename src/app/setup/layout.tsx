import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Use your own Spotify',
  description: 'Point The Intros Game at your own Spotify app so the five-account limit is yours, not somebody else’s.',
}

export default function SetupLayout({ children }: { children: React.ReactNode }) {
  return children
}
