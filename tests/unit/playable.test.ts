import { expect, test } from '@playwright/test'
import { playable } from '@/lib/spotify'

const track = (over: Record<string, unknown> = {}) => ({
  id: 'a',
  uri: 'spotify:track:a',
  name: 'Song',
  artists: [{ name: 'Act' }],
  album: { name: 'Album', images: [] },
  ...over,
})

test.describe('which tracks can reach the player', () => {
  test('accepts an ordinary track', () => {
    expect(playable(track())).toBe(true)
  })

  test('accepts a track when Spotify says nothing about the market', () => {
    expect(playable(track({ is_playable: undefined }))).toBe(true)
  })

  test('rejects a track not licensed in the host’s country', () => {
    expect(playable(track({ is_playable: false }))).toBe(false)
  })

  test('rejects a local file someone added to their playlist', () => {
    expect(playable(track({ is_local: true, uri: 'spotify:local:::Mixtape:120' }))).toBe(false)
  })

  test('rejects a podcast episode', () => {
    expect(playable(track({ uri: 'spotify:episode:abc' }))).toBe(false)
  })

  test('rejects the empty slots playlists sometimes return', () => {
    expect(playable(null)).toBe(false)
    expect(playable(undefined)).toBe(false)
  })
})
