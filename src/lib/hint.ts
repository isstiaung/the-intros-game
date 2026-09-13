/** Letters, digits and the marks that combine with them — everything worth hiding. */
export const HIDEABLE = /[\p{L}\p{N}\p{M}]/u

/** Apostrophes inside a word join it ("Don't") rather than splitting it. */
const JOINER = /['’]/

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
