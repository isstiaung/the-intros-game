'use client'

import { useCallback, useRef, useState } from 'react'

/**
 * Says what just happened to anyone using a screen reader: a buzz, a verdict, a
 * score. The room hears it out loud and sees it flash; without this, nothing
 * on the page changed in a way a screen reader would announce.
 */
export function useAnnouncer() {
  const [message, setMessage] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const announce = useCallback((text: string) => {
    // Cleared first, so the same words twice in a row are still read twice.
    setMessage('')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setMessage(text), 60)
  }, [])

  const region = (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  )

  return { announce, region }
}
