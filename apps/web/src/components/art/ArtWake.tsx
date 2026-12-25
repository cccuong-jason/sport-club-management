'use client'

import { useRef } from 'react'
import { useWake } from '@/components/brand/use-wake'
import type { Shown } from './shown'

/** Moves the picture beside it; loads that picture's own act and nothing else. */
export function ArtWake({ shown, after }: { shown: Shown; after?: number }) {
  const ref = useRef<HTMLElement>(null)
  useWake(ref, (svg) => import('./stage').then((m) => m.animate(svg, shown, after)))
  return <i ref={ref} hidden />
}
