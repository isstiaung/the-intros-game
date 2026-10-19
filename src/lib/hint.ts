import { withoutCredits } from '@/lib/spotify'

/**
 * Whether a character is worth hiding: it holds a letter or a digit. Tested
 * per grapheme, so a letter goes together with its accents or vowel signs, and
 * an emoji is never taken for a letter. Counted by code point, the variation
 * selector in "❤️" — a combining mark — was hidden as a letter of its own, and
 * "तुम ही हो" claimed eight letters where a reader sees four.
 */
export const HIDEABLE = /[\p{L}\p{N}]/u

/** Apostrophes inside a word join it ("Don't") rather than splitting it. */
const JOINER = /['’]/

/** What clings to the character before it: marks, joiners, skin tones, tag characters. */
const CLINGS = /^[\p{M}‍\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]$/u
/** One half of a flag, which is a pair of regional indicators. */
const FLAG_HALF = /^[\u{1f1e6}-\u{1f1ff}]$/u

/**
 * The characters a reader sees, by the rules of Unicode's own segmentation
 * where the browser has Intl.Segmenter. The fallback covers what titles carry:
 * combining marks and vowel signs, joined emoji, skin tones and flags.
 */
export function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment)
  }
  return roughGraphemes(text)
}

/** graphemes() without Intl.Segmenter. Exported so the tests can hold it to the real thing. */
export function roughGraphemes(text: string): string[] {
  const out: string[] = []
  for (const c of text) {
    const last = out[out.length - 1]
    const joins =
      last !== undefined && (CLINGS.test(c) || last.endsWith('‍') || (FLAG_HALF.test(c) && FLAG_HALF.test(last)))
    if (joins) out[out.length - 1] = last + c
    else out.push(c)
  }
  return out
}

/**
 * The title the hint works from. A trailing "(feat. …)", "(with …)" or
 * '(From "…")' is billing rather than the song's name, and covering it spent
 * reveals on the featured artist or the film before the title itself.
 */
export const hintTitle = (title: string) => withoutCredits(title)

/**
 * The order a title's characters come uncovered: the first letter of every word
 * before anything else, since word starts help a host check a shouted guess most
 * while giving away least. Then the rest, left to right.
 *
 * A letter straight after an in-word apostrophe is not a word start. Without
 * that, "Don't Look Back in Anger" spent its second hint on the "t".
 */
export function revealOrder(chars: string[]): number[] {
  const starts: number[] = []
  const rest: number[] = []
  chars.forEach((c, i) => {
    if (!HIDEABLE.test(c)) return
    const prev = chars[i - 1]
    const joined = prev !== undefined && JOINER.test(prev) && i >= 2 && HIDEABLE.test(chars[i - 2])
    if (i === 0 || (!HIDEABLE.test(prev) && !joined)) starts.push(i)
    else rest.push(i)
  })
  return [...starts, ...rest]
}
