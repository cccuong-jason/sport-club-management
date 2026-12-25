'use client'

import { useEffect, useLayoutEffect, useRef, type ComponentProps } from 'react'

/**
 * Marks its picture `data-live` while it is on screen: only then does anything in it repeat. Once
 * the sport has changed it is `data-swapped`: the next court and ball fade in, the first ones are
 * simply there, so the page's first paint does not wait for them.
 */
export function LiveForce({ sport, ...props }: ComponentProps<'span'> & { sport: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const first = useRef(sport)
  useLayoutEffect(() => {
    if (first.current !== sport) ref.current?.setAttribute('data-swapped', '')
  }, [sport])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([seen]) => {
      el.toggleAttribute('data-live', !!seen?.isIntersecting)
    })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return <span ref={ref} aria-hidden {...props} />
}
