'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { useWake } from '@/components/brand/use-wake'
import { watchTyping } from './typing'
import type { Rally } from './stage'

/**
 * Plays the banner before it once the page is idle, and holds the button that stops it (WCAG 2.2.2).
 * Under reduced motion nothing is loaded and there is no button.
 */
export function RallyMotion({ first }: { first: number }) {
  const t = useTranslations('Auth')
  const ref = useRef<HTMLSpanElement>(null)
  const rally = useRef<Rally | null>(null)
  const [state, setState] = useState<'still' | 'on' | 'paused'>('still')
  useWake(ref, async (el) => {
    const root = el as unknown as HTMLElement
    const { start } = await import('./stage')
    const r = (rally.current = start(root, first))
    const form = root.closest('.auth-screen')
    const unwatch = form ? watchTyping(form, (typing) => r.set({ typing })) : undefined
    setState('on')
    return () => {
      unwatch?.()
      r.stop()
      rally.current = null
    }
  })
  useEffect(() => {
    const quiet = matchMedia('(prefers-reduced-motion: reduce)')
    const gone = () => quiet.matches && setState('still')
    quiet.addEventListener('change', gone)
    return () => quiet.removeEventListener('change', gone)
  }, [])
  const paused = state === 'paused'
  return (
    <span ref={ref} className="rally-stop">
      {state !== 'still' && (
        <button
          type="button"
          aria-label={t(paused ? 'playBanner' : 'pauseBanner')}
          onClick={() => {
            rally.current?.set({ paused: !paused })
            setState(paused ? 'on' : 'paused')
          }}
        >
          <svg viewBox="0 0 24 24" width={20} height={20} fill="currentColor" aria-hidden>
            <path d={paused ? 'M7 4L20 12L7 20Z' : 'M6 4H10.5V20H6ZM13.5 4H18V20H13.5Z'} />
          </svg>
        </button>
      )}
    </span>
  )
}
