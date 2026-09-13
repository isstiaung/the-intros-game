import { expect, test } from '@playwright/test'
import { findClientId, isClientId } from '@/lib/spotify'

const ID = '68f226a0b1c2d3e4f5a6b7c8d9e0f1a2'

test.describe('finding a client ID in whatever was pasted', () => {
  test('takes the bare ID, with whitespace and capitals', () => {
    expect(findClientId(`  ${ID.toUpperCase()}\n`)).toBe(ID)
    expect(isClientId(ID)).toBe(true)
  })

  test('takes the dashboard address of the app, including its settings page', () => {
    expect(findClientId(`https://developer.spotify.com/dashboard/${ID}`)).toBe(ID)
    expect(findClientId(`https://developer.spotify.com/dashboard/${ID}/settings`)).toBe(ID)
  })

  test('refuses anything without a full ID in it', () => {
    expect(findClientId('https://developer.spotify.com/dashboard')).toBeNull()
    expect(findClientId(ID.slice(0, 31))).toBeNull()
    expect(findClientId('')).toBeNull()
  })
})
