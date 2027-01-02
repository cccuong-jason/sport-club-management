'use client'

import { useMemo } from 'react'
import { useEffects } from './use-effects'

const LOAD = {
  faq: () => import('./effects/questions').then((m) => m.startQuestions),
  'to-top': () => import('./effects/to-top').then((m) => m.startToTop),
  features: () => import('./effects/features').then((m) => m.startFeatures),
  handoff: () => import('./effects/handoff').then((m) => m.startHandoff),
  showcase: () => import('./effects/showcase').then((m) => m.startShowcase),
}

/** Starts the motion of a section that the server drew, when it is near. Draws nothing. */
export function SceneEffects({ section }: { section: keyof typeof LOAD }) {
  const ref = useMemo(
    () => ({
      get current() {
        return document.getElementById(section)
      },
    }),
    [section],
  )
  useEffects(ref, LOAD[section], true)
  return null
}
