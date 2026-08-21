'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClipState } from '@/game/types'

/** Where the clip is right now, from the server's clock rather than ours. */
export function elapsedFrom(clip: ClipState, now: number): number {
  const raw = clip.status === 'playing' ? clip.elapsedMs + (now - clip.since) : clip.elapsedMs
  return Math.max(0, Math.min(raw, clip.limitMs))
}

/** Ticks the countdown on animation frames while the clip runs. */
export function useClipClock(clip: ClipState | null, serverNow: () => number): number {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!clip) {
      setElapsed(0)
      return
    }
    let frame = 0
    const tick = () => {
      setElapsed(elapsedFrom(clip, serverNow()))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [clip, serverNow])

  return elapsed
}

interface AudioOptions {
  /** Just the audio URL — never the metadata, so players can't read the answer. */
  src: string | null
  clip: ClipState | null
  serverNow: () => number
  /** False on devices that should stay silent — e.g. players in Buzzers In mode. */
  active: boolean
  /** Fires once when the clip reaches this rung's limit. */
  onEnded?: () => void
}

/**
 * Drives a single audio element from the room's clip state. Every device runs
 * the same maths against the shared clock, which is what keeps Down the Line
 * in step without streaming anything between phones.
 */
export function useClipAudio({ src, clip, serverNow, active, onEnded }: AudioOptions) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [armed, setArmed] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const endedRef = useRef(false)
  const endedCb = useRef(onEnded)
  endedCb.current = onEnded

  if (typeof window !== 'undefined' && !audioRef.current) {
    audioRef.current = new Audio()
    audioRef.current.preload = 'auto'
  }

  /**
   * Browsers refuse programmatic playback until the user has interacted, so we
   * spend one real tap unlocking the element and reuse it for the whole game.
   */
  const arm = useCallback(async () => {
    const audio = audioRef.current
    if (!audio) return
    try {
      audio.muted = true
      await audio.play()
      audio.pause()
      audio.currentTime = 0
      audio.muted = false
      setArmed(true)
      setBlocked(false)
    } catch {
      setBlocked(true)
    }
  }, [])

  // Load the track without playing it, so the first tap isn't spent buffering.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !src) return
    if (audio.src !== src) {
      audio.src = src
      audio.load()
    }
    endedRef.current = false
  }, [src])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !clip || !src) return

    if (!active || clip.status !== 'playing') {
      if (!audio.paused) audio.pause()
      return
    }

    let frame = 0
    const follow = () => {
      const elapsed = elapsedFrom(clip, serverNow())

      if (elapsed >= clip.limitMs) {
        if (!audio.paused) audio.pause()
        if (!endedRef.current) {
          endedRef.current = true
          endedCb.current?.()
        }
        return
      }

      // Only correct real drift; nudging every frame makes it stutter.
      const target = elapsed / 1000
      if (Math.abs(audio.currentTime - target) > 0.35) audio.currentTime = target

      if (audio.paused) {
        audio.play().catch(() => setBlocked(true))
      }
      frame = requestAnimationFrame(follow)
    }

    frame = requestAnimationFrame(follow)
    return () => cancelAnimationFrame(frame)
  }, [clip, src, active, serverNow])

  // Never leave sound running when the component goes away.
  useEffect(() => () => audioRef.current?.pause(), [])

  return { arm, armed, blocked }
}
