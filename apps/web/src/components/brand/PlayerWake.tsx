'use client'

import { useEffect, useRef } from 'react'

/**
 * Brings the still player beside it to life: once it is on screen and the browser is idle, the rig
 * is loaded (one shared chunk) and takes over. Never under reduced motion; without the chunk the
 * drawing simply stands still.
 */
export function PlayerWake() {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const svg = ref.current?.previousElementSibling as SVGSVGElement | null
    if (!svg || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let stop: (() => void) | undefined
    let gone = false
    const load = () =>
      import('./rig').then(
        (m) => {
          if (!gone) stop = m.animate(svg)
        },
        () => {},
      )
    const io = new IntersectionObserver((seen) => {
      if (!seen.some((e) => e.isIntersecting)) return
      io.disconnect()
      // Safari has no idle callback.
      if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 3000 })
      else setTimeout(load, 600)
    })
    io.observe(svg)
    return () => {
      gone = true
      io.disconnect()
      stop?.()
    }
  }, [])
  return <i ref={ref} hidden />
}
