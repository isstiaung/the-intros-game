/**
 * The browse axes offered above the search box.
 *
 * Decades lean on Spotify's `year:` search filter, so they get a real shuffle.
 * Languages are a curated list: Spotify has no language taxonomy or endpoint —
 * artist genre tags carry language-ish values inconsistently, and the
 * genre-seed endpoint is deprecated for new apps — so there is nothing to fetch.
 */
export interface Decade {
  id: string
  label: string
  from: number
  to: number
}

export const DECADES: Decade[] = [
  { id: '1950s', label: '1950s', from: 1950, to: 1959 },
  { id: '1960s', label: '1960s', from: 1960, to: 1969 },
  { id: '1970s', label: '1970s', from: 1970, to: 1979 },
  { id: '1980s', label: '1980s', from: 1980, to: 1989 },
  { id: '1990s', label: '1990s', from: 1990, to: 1999 },
  { id: '2000s', label: '2000s', from: 2000, to: 2009 },
  { id: '2010s', label: '2010s', from: 2010, to: 2019 },
  { id: '2020s', label: '2020s', from: 2020, to: 2029 },
]

export interface Language {
  id: string
  label: string
  emoji: string
  /** What to actually put to Spotify, which indexes playlists by name. */
  query: string
}

export const LANGUAGES: Language[] = [
  { id: 'hindi', label: 'Hindi', emoji: '🇮🇳', query: 'hindi hits' },
  { id: 'tamil', label: 'Tamil', emoji: '🎬', query: 'tamil hits' },
  { id: 'telugu', label: 'Telugu', emoji: '🪔', query: 'telugu hits' },
  { id: 'punjabi', label: 'Punjabi', emoji: '🪘', query: 'punjabi hits' },
  { id: 'malayalam', label: 'Malayalam', emoji: '🥥', query: 'malayalam hits' },
  { id: 'kannada', label: 'Kannada', emoji: '🌺', query: 'kannada hits' },
  { id: 'bengali', label: 'Bengali', emoji: '🐅', query: 'bengali hits' },
  { id: 'marathi', label: 'Marathi', emoji: '🧡', query: 'marathi hits' },
  { id: 'english', label: 'English', emoji: '🌍', query: 'english hits' },
  { id: 'korean', label: 'Korean', emoji: '🇰🇷', query: 'k-pop hits' },
  { id: 'spanish', label: 'Spanish', emoji: '🇪🇸', query: 'latin hits' },
  { id: 'japanese', label: 'Japanese', emoji: '🇯🇵', query: 'j-pop hits' },
]

export const AXES = [
  { id: 'genre', label: 'Genre', emoji: '🎸' },
  { id: 'artist', label: 'Artist', emoji: '🎤' },
  { id: 'decade', label: 'Decade', emoji: '📅' },
  { id: 'language', label: 'Language', emoji: '🗣️' },
] as const

export type AxisId = (typeof AXES)[number]['id']
