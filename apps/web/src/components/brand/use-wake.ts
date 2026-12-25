import { useEffect, type RefObject } from 'react'

/**
 * Brings the still drawing beside `ref` to life: once it is on screen and the browser is idle,
 * `start` loads what moves it. Never under reduced motion; when that fails it simply stands still.
 */
export function useWake(
  ref: RefObject<HTMLElement | null>,
  start: (svg: SVGSVGElement) => Promise<(() => void) | undefined>,
) {
  useEffect(() => {
    const svg = ref.current?.previousElementSibling as SVGSVGElement | null
    if (!svg || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let stop: (() => void) | undefined
    let gone = false
    const load = () => {
      if (gone) return
      start(svg).then(
        (s) => {
          if (gone) s?.()
          else stop = s
        },
        () => {},
      )
    }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a drawing of its own per mount
  }, [])
}
