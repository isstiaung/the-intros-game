import type { Metadata, Viewport } from 'next'
import { Bungee, Space_Grotesk, Space_Mono } from 'next/font/google'
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SITE_URL } from '@/lib/site'
import { SpotifyConfig } from '@/components/SpotifyConfig'
import './globals.css'

// Bungee is a signage face: loud by nature, so it is rationed to title cards,
// scores and the room code. Space Grotesk carries everything readable.
const display = Bungee({ weight: '400', subsets: ['latin'], variable: '--font-display', display: 'swap' })
const body = Space_Grotesk({ subsets: ['latin'], variable: '--font-body', display: 'swap' })
const mono = Space_Mono({ weight: ['400', '700'], subsets: ['latin'], variable: '--font-mono', display: 'swap' })

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} — ${SITE_TAGLINE}`,
    template: `%s · ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    'music quiz', 'party game', 'name that tune', 'guess the song',
    'intros round', 'buzzer game', 'pub quiz', 'music trivia', 'drinking game',
  ],
  authors: [{ name: SITE_NAME }],
  category: 'games',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'en_GB',
    url: SITE_URL,
    siteName: SITE_NAME,
    title: `${SITE_NAME} — ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: `${SITE_NAME} — ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large' },
  },
  // Lets a phone run the buzzer full-bleed once it is saved to the home screen.
  appleWebApp: { capable: true, title: 'Intros', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false, email: false, address: false },
}

export const viewport: Viewport = {
  themeColor: '#140b29',
  width: 'device-width',
  initialScale: 1,
  // Full-bleed under the translucent status bar; the shell pads by the
  // safe-area insets so nothing lands under the notch.
  viewportFit: 'cover',
  // No maximumScale: blocking pinch-zoom fails people who need it. Every
  // button carries touch-action: manipulation instead, which is what stops a
  // fast second tap on Play or Got it zooming the page.
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        {/* Read here, on the server, so a deployment variable reaches the
            browser without needing to be present at build time. */}
        <SpotifyConfig clientId={process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID ?? ''} />
        {children}
      </body>
    </html>
  )
}
