'use client'

import { useTranslations } from 'next-intl'
import { LazyPlayer } from '@/components/brand/LazyPlayer'

export default function ErrorPage({ reset }: { reset: () => void }) {
  const t = useTranslations('States.error')
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center" role="alert">
      <LazyPlayer sport={null} move="look" className="player-large mb-3" />
      <h1 className="page-title">{t('title')}</h1>
      <p className="max-w-prose text-muted-foreground">{t('body')}</p>
      <button type="button" onClick={reset} className="btn btn-primary mt-3">
        {t('retry')}
      </button>
    </div>
  )
}
