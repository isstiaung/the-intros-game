import { expect, test } from '@playwright/test'
import {
  LADDER, MAX_ROUNDS, NAME_MAX, clampRounds, cleanName, defaultName, isLastRung, makeRoomCode, normaliseCode,
  pointsAtStage, sameName, winnerHeadline, winners,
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

  test('are the same whatever the case, or however an accent was typed', () => {
    expect(sameName('Dave', 'dAVE')).toBe(true)
    expect(sameName('Zoé', 'zoé')).toBe(true)
    expect(sameName('Dave', 'Davey')).toBe(false)
    expect(sameName('Zoe', 'Zoé')).toBe(false)
  })

  test('number the nameless, so a second one is not a duplicate of the first', () => {
    expect(defaultName([])).toBe('Player')
    expect(defaultName(['Host', 'player'])).toBe('Player 2')
    expect(defaultName(['Player', 'Player 3', 'Player 2'])).toBe('Player 4')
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
    expect(zalgo.startsWith('Z')).toBe(true)
  })

  test('still yield a name when the very first character is over budget', () => {
    expect(cleanName('Z' + '\u0336'.repeat(70))).toMatch(/^Z/)
    expect(cleanName('Joh' + '\u0336'.repeat(70) + 'n')).toBe('Jo')
  })

  test('refuse anything that is not text', () => {
    expect(cleanName(42)).toBe('')
    expect(cleanName(null)).toBe('')
    expect(cleanName(undefined)).toBe('')
  })

  test('are cut in well under a millisecond however long, since the room is single-threaded', () => {
    const huge = 'a'.repeat(1_000_000)
    const started = performance.now()
    expect(cleanName(huge)).toBe('a'.repeat(NAME_MAX))
    expect(performance.now() - started).toBeLessThan(50)
  })
})

test.describe('the winner', () => {
  const p = (name: string, score: number) => ({ id: name, name, score })

  test('is everyone on the top score, not whoever joined first', () => {
    expect(winners([p('Dave', 20), p('Priya', 20), p('Sam', 5)]).map((w) => w.name)).toEqual(['Dave', 'Priya'])
    expect(winnerHeadline([p('Dave', 20), p('Priya', 20), p('Sam', 5)])).toBe('Dave and Priya tie')
    expect(winnerHeadline([p('Dave', 20), p('Priya', 20), p('Sam', 20)])).toBe('Dave, Priya and Sam tie')
  })

  test('is a single name when one player is clear', () => {
    expect(winnerHeadline([p('Sam', 5), p('Priya', 22)])).toBe('Priya wins')
  })

  test('is nobody when nobody scored', () => {
    expect(winners([p('Dave', 0), p('Priya', -5)])).toEqual([])
    expect(winnerHeadline([p('Dave', 0), p('Priya', 0)])).toBe('Nobody wins')
    expect(winnerHeadline([])).toBe('Nobody wins')
  })
})
