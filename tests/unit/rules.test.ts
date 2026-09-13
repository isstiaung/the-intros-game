import { expect, test } from '@playwright/test'
import {
  LADDER, MAX_ROUNDS, NAME_MAX, clampRounds, cleanName, isLastRung, makeRoomCode, normaliseCode, pointsAtStage,
} from '@/game/rules'

test.describe('the ladder', () => {
  test('matches the agreed scoring', () => {
    expect(LADDER.map((r) => [r.ms, r.points])).toEqual([[3000, 15], [5000, 10], [10000, 7], [15000, 5], [30000, 2]])
  })

  test('pays less the more of the song the room has heard', () => {
    for (let i = 1; i < LADDER.length; i++) {
      expect(LADDER[i].ms).toBeGreaterThan(LADDER[i - 1].ms)
      expect(LADDER[i].points).toBeLessThan(LADDER[i - 1].points)
    }
  })

  test('treats any stage past the end as the last rung', () => {
    expect(pointsAtStage(99)).toBe(2)
    expect(isLastRung(LADDER.length - 1)).toBe(true)
    expect(isLastRung(0)).toBe(false)
  })
})

test.describe('game length', () => {
  test('stays between 5 and the ceiling', () => {
    expect(clampRounds(500)).toBe(MAX_ROUNDS)
    expect(clampRounds(1)).toBe(5)
    expect(clampRounds(20)).toBe(20)
  })

  test('falls back to the default for nonsense', () => {
    expect(clampRounds(Number.NaN)).toBe(20)
  })
})

test.describe('room codes and names', () => {
  test('never use characters that are easy to mishear across a noisy room', () => {
    for (let i = 0; i < 500; i++) expect(makeRoomCode()).toMatch(/^[ABCDEFGHJKLMNPQRTUVWXYZ2346789]{4}$/)
  })

  test('normalise whatever people type', () => {
    expect(normaliseCode(' ab-c9x ')).toBe('ABC9')
  })

  test('tidy names and cap their length', () => {
    expect(cleanName('  Tarun   Rao  ')).toBe('Tarun Rao')
    expect(cleanName('x'.repeat(40))).toHaveLength(NAME_MAX)
  })
})

test.describe('hostile names', () => {
  test('are capped by visible characters, never splitting an emoji', () => {
    const name = cleanName('a' + '🎸'.repeat(20))
    expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(Array.from(name)).toHaveLength(NAME_MAX)
  })

  test('keep combining accents with their letters', () => {
    const accented = 'e\u0301' // é written as a letter plus a combining accent
    expect(cleanName(accented.repeat(20))).toBe(accented.repeat(NAME_MAX))
  })

  test('cannot smuggle a wall of stacked accents under the character cap', () => {
    const zalgo = cleanName(('Z' + '\u0336'.repeat(200)).repeat(NAME_MAX))
    expect(zalgo.length).toBeLessThanOrEqual(NAME_MAX * 4)
  })
})
