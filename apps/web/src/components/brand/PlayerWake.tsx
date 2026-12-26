'use client'

import { useRef } from 'react'
import { useWake } from './use-wake'

/** Moves the player beside it, with the rig (one shared chunk). */
export function PlayerWake() {
  const ref = useRef<HTMLElement>(null)
  useWake(ref, (svg) => import('./rig').then((m) => m.animate(svg)))
  return <i ref={ref} hidden />
}
