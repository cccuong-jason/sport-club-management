'use client'

import { LocateFixed } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { usePathname, useRouter } from '@/i18n/routing'

/**
 * Asks the browser for the player's position once and puts it in the URL; the server page
 * searches from there. The position is never stored.
 */
export function LocateButton({ query }: { query: string }) {
  const t = useTranslations('Venues')
  const router = useRouter()
  const pathname = usePathname()
  const [state, setState] = useState<'idle' | 'locating' | 'denied'>('idle')
  const locate = () => {
    if (!('geolocation' in navigator)) return setState('denied')
    setState('locating')
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const params = new URLSearchParams({
          lat: p.coords.latitude.toFixed(5),
          lng: p.coords.longitude.toFixed(5),
        })
        if (query) params.set('q', query)
        setState('idle')
        router.push(`${pathname}?${params}`)
      },
      () => setState('denied'),
      { maximumAge: 300_000, timeout: 15_000 },
    )
  }
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={locate}
        disabled={state === 'locating'}
        className="inline-flex h-11 items-center gap-2 rounded-xl bg-action px-4 text-sm font-semibold text-action-foreground hover:bg-action/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        <LocateFixed className="size-4" aria-hidden />
        {state === 'locating' ? t('locating') : t('useLocation')}
      </button>
      {state === 'denied' && (
        <p role="alert" className="text-sm text-danger">
          {t('locationDenied')}
        </p>
      )}
    </div>
  )
}
