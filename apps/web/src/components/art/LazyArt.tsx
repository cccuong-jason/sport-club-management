'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import type { Shown } from './shown'

/**
 * A picture for client screens that seldom show one (the error page, an empty bell): it comes in
 * its own chunk, and when even that fails (offline) the words beside it are enough. Its room is
 * kept, so nothing moves when it comes.
 */
export function LazyArt({ className, ...shown }: Shown & { className?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const [drawn, setDrawn] = useState<{ view: string; html: string } | null>(null)
  useEffect(() => {
    let gone = false
    void import('./stage')
      .then(async (m) => {
        const pic = await m.load(shown)
        if (pic && !gone) setDrawn({ view: pic.view.join(' '), html: m.markup(pic) })
      })
      .catch(() => {})
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one picture per mount
  }, [])
  useEffect(() => {
    const svg = ref.current
    if (!drawn || !svg || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let stop: (() => void) | undefined
    let gone = false
    void import('./stage')
      .then((m) => m.animate(svg, shown))
      .then((s) => (gone ? s?.() : (stop = s)))
      .catch(() => {})
    return () => {
      gone = true
      stop?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one picture per mount
  }, [drawn])
  return (
    <span aria-hidden className={cn('scene', className)} data-lazy>
      {drawn && (
        <svg
          ref={ref}
          className="art"
          viewBox={drawn.view}
          data-art="scene"
          dangerouslySetInnerHTML={{ __html: drawn.html }}
        />
      )}
    </span>
  )
}
