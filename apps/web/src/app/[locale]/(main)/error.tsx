'use client'

import { useTranslations } from 'next-intl'
import { LazyArt } from '@/components/art/LazyArt'

export default function ErrorPage({ reset }: { reset: () => void }) {
  const t = useTranslations('States.error')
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
