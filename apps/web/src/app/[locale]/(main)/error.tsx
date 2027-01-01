'use client'

import { useTranslations } from 'next-intl'
import { useEffect } from 'react'
import { LazyArt } from '@/components/art/LazyArt'

export default function ErrorPage({ reset }: { reset: () => void }) {
  const t = useTranslations('States.error')
  // Without a network it is not this page that failed: the service worker has the page that says so.
  useEffect(() => {
    if (!navigator.onLine && navigator.serviceWorker?.controller) location.reload()
  }, [])
  return (
    <div className="panel lost" role="alert">
      <LazyArt scene="error" className="mb-3" />
      <h1 className="page-title">{t('title')}</h1>
      <p className="panel-text">{t('body')}</p>
      <div className="lost-ways">
        <button type="button" onClick={reset} className="btn btn-primary">
          {t('retry')}
        </button>
      </div>
    </div>
  )
}
