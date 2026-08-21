import type { Metadata, Viewport } from 'next'
import { Bungee, Space_Grotesk, Space_Mono } from 'next/font/google'
import './globals.css'

// Bungee is a signage face: loud by nature, so it is rationed to title cards,
// scores and the room code. Space Grotesk carries everything readable.
const display = Bungee({ weight: '400', subsets: ['latin'], variable: '--font-display', display: 'swap' })
const body = Space_Grotesk({ subsets: ['latin'], variable: '--font-body', display: 'swap' })
const mono = Space_Mono({ weight: ['400', '700'], subsets: ['latin'], variable: '--font-mono', display: 'swap' })

export const metadata: Metadata = {
  title: 'The Intros Game',
  description: 'Name the song before the intro runs out. A party music quiz for a room full of people.',
}

export const viewport: Viewport = {
  themeColor: '#140b29',
  width: 'device-width',
  initialScale: 1,
  // The buzzer is a big tap target; stop double-tap zoom fighting it.
  maximumScale: 1,
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  )
}
