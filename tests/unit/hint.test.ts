import { expect, test } from '@playwright/test'
import { graphemes, HIDEABLE, hintTitle, revealOrder, roughGraphemes } from '@/lib/hint'

/** The title as the host sees it after `shown` taps of + Letter. */
function mask(title: string, shown: number): string {
  const chars = graphemes(hintTitle(title))
  const open = new Set(revealOrder(chars).slice(0, shown))
  return chars.map((c, i) => (HIDEABLE.test(c) && !open.has(i) ? '_' : c)).join('')
}

/** How many letters the hint says the title has. */
const letters = (title: string) => revealOrder(graphemes(hintTitle(title))).length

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

test.describe('hint characters, as a reader sees them', () => {
  test('counts a letter and its vowel sign as one', () => {
    // By code point this claimed eight letters.
    expect(letters('तुम ही हो')).toBe(4)
    expect(mask('तुम ही हो', 0)).toBe('__ _ _')
    expect(mask('तुम ही हो', 3)).toBe('तु_ ही हो')
  })

  test('never hides an emoji, whatever modifiers or joiners it carries', () => {
    // The variation selector in ❤️ is a combining mark, and was hidden as a letter.
    expect(letters('Love ❤️')).toBe(4)
    expect(mask('Love ❤️ 👍🏽 👨‍👩‍👧 🇮🇳', 0)).toBe('____ ❤️ 👍🏽 👨‍👩‍👧 🇮🇳')
  })

  test('keeps an accent with its letter, composed or not', () => {
    expect(mask('Beyonce\u0301', 1)).toBe('B______')
    expect(letters('Beyonce\u0301')).toBe(7)
  })

  test('the fallback splits titles the same way Intl.Segmenter does', () => {
    for (const title of ['तुम ही हो', 'Love ❤️', '👍🏽 Like', '👨‍👩‍👧 family', '🇮🇳🇬🇧 flags', 'Beyonce\u0301', '1️⃣ One', 'かがみ']) {
      expect(roughGraphemes(title)).toEqual(graphemes(title))
    }
  })
})

test.describe('the title the hint works from', () => {
  test('leaves off a trailing feat, with or from', () => {
    expect(hintTitle('Tum Hi Ho (From "Aashiqui 2")')).toBe('Tum Hi Ho')
    expect(hintTitle('Peaches (feat. Daniel Caesar & Giveon)')).toBe('Peaches')
    expect(hintTitle('Señorita (with Camila Cabello)')).toBe('Señorita')
    expect(letters('Tum Hi Ho (From "Aashiqui 2")')).toBe(7)
  })

  test('keeps anything that is part of the name', () => {
    expect(hintTitle('Stay With Me')).toBe('Stay With Me')
    expect(hintTitle('Song (Without You)')).toBe('Song (Without You)')
  })
})
