'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { untilOf } from '@/lib/until'

/** How long it still is, as people say it ("just over 9 hours to go"), following the clock. */
export function Countdown({ to, now }: { to: string; now: string }) {
  const t = useTranslations('Home.until')
  const [at, setAt] = useState(() => Date.parse(now))
  useEffect(() => {
    const timer = setInterval(() => setAt(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const { key, count } = untilOf(Date.parse(to), at)
  return t(key, { count })
}
