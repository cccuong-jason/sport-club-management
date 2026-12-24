'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'

/** "2 days", "3h20", "45 min" to kick-off, following the clock while the page is open. */
export function Countdown({ to, now }: { to: string; now: string }) {
  const t = useTranslations('Match.duration')
  const [at, setAt] = useState(() => Date.parse(now))
  useEffect(() => {
    const timer = setInterval(() => setAt(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const total = Math.max(1, Math.ceil((Date.parse(to) - at) / 60_000))
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  if (hours >= 48) return t('days', { days: Math.floor(hours / 24) })
  if (hours === 0) return t('minutes', { minutes })
  return minutes === 0
    ? t('hours', { hours })
    : t('hoursMinutes', { hours, minutes: String(minutes).padStart(2, '0') })
}
