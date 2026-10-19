'use client'

const COLOURS = ['var(--shock)', 'var(--volt)', 'var(--sun)']
const PIECES = 36

/**
 * A one-shot burst of ben-day dots in the three accents, for the end of the
 * night. Positions come from the index, not Math.random, so the server render
 * and the browser agree and nothing shifts on hydration. Pure CSS once
 * mounted; reduced motion leaves it out entirely.
 */
export function Confetti() {
  return (
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: PIECES }, (_, i) => {
        const angle = (i / PIECES) * Math.PI * 2 + (i % 3) * 0.35
        const reach = 110 + ((i * 37) % 90)
        return (
          <span
            key={i}
            className="confetti__dot"
            style={{
              ['--x' as string]: `${Math.cos(angle) * reach * 1.6}px`,
              ['--y' as string]: `${Math.sin(angle) * reach - 40}px`,
              ['--c' as string]: COLOURS[i % COLOURS.length],
              ['--s' as string]: `${8 + ((i * 7) % 10)}px`,
              ['--d' as string]: `${(i % 6) * 40}ms`,
            }}
          />
        )
      })}
    </div>
  )
}
