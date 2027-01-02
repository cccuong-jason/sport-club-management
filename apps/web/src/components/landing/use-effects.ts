'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'

export type Running = { stop(): void }

/**
 * Loads what moves in one section after the page has been painted, and starts it there. The page is whole
 * without it: a file that does not come is left out. `calm`: the visitor asked for less motion. With `near`
 * it waits until the section is less than a screen away.
 */
export function useEffects<T extends Running>(
  section: RefObject<HTMLElement | null>,
  load: () => Promise<(section: HTMLElement, calm: boolean) => T>,
  near = false,
): { current: RefObject<T | null>; moving: boolean } {
  const current = useRef<T | null>(null)
  const [moving, setMoving] = useState(false)
  useEffect(() => {
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const start = () =>
      void load()
        .then((run) => {
          if (gone || !section.current) return
          const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
          current.current = run(section.current, calm)
          setMoving(!calm)
        })
        .catch(() => {})
    const view = near
      ? new IntersectionObserver(
          ([e]) => {
            if (!e!.isIntersecting) return
            view!.disconnect()
            start()
          },
          { rootMargin: '80% 0%' },
        )
      : null
    const loaded = () =>
      void (timer = setTimeout(
        () => (view && section.current ? view.observe(section.current) : start()),
        60,
      ))
    if (document.readyState === 'complete') loaded()
    else addEventListener('load', loaded, { once: true })
    return () => {
      gone = true
      clearTimeout(timer)
      view?.disconnect()
      removeEventListener('load', loaded)
      current.current?.stop()
      current.current = null
    }
    // One start per mounted section; `load` names a file and never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return { current, moving }
}

/** Runs `run` when `value` changes, never for the first one. */
export function useChange(value: unknown, run: () => void) {
  const before = useRef(value)
  useEffect(() => {
    if (before.current === value) return
    before.current = value
    run()
  })
}
