import { expect, test } from '@playwright/test'
import { HIDEABLE, revealOrder } from '@/lib/hint'

/** The title as the host sees it after `shown` taps of + Letter. */
function mask(title: string, shown: number): string {
  const chars = Array.from(title)
  const open = new Set(revealOrder(chars).slice(0, shown))
  return chars.map((c, i) => (HIDEABLE.test(c) && !open.has(i) ? '_' : c)).join('')
}

test.describe('hint reveal order', () => {
  test('uncovers every word start before the rest of any word', () => {
    expect(mask('Kal Ho Naa Ho', 4)).toBe('K__ H_ N__ H_')
  })

  test('keeps an in-word apostrophe as part of the word', () => {
    // The regression: "Don't" was split in two, so hint two revealed its "t".
    expect(mask("Don't Look Back in Anger", 2)).toBe("D__'_ L___ ____ __ _____")
    expect(mask('I’m Yours', 2)).toBe('I’_ Y____')
  })

  test('still treats a quoted word after a space as a word of its own', () => {
    expect(mask("Rock 'n' Roll", 3)).toBe("R___ 'n' R___")
  })

  test('hides digits and counts them as word starts', () => {
    expect(mask('99 Luftballons', 1)).toBe('9_ ___________')
    expect(mask('99 Luftballons', 2)).toBe('9_ L__________')
  })

  test('never hides spaces or punctuation', () => {
    expect(mask('Hey, Jude!', 0)).toBe('___, ____!')
  })

  test('shows the whole title once every letter is asked for', () => {
    const title = "Don't Look Back in Anger"
    expect(mask(title, revealOrder(Array.from(title)).length)).toBe(title)
  })
})
