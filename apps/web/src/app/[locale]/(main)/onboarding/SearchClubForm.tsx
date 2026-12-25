'use client'

import { useEffect, useState, useTransition } from 'react'
import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import { useActionToast } from '@/hooks/use-action'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { SPORTS, isSport } from '@/lib/format'
import { joinClubAction, searchClubsAction } from './actions'

type Club = { id: string; name: string; sport: string }

export function SearchClubForm({ onBack }: { onBack: () => void }) {
  const [query, setQuery] = useState('')
  const [sport, setSport] = useState('all')
  const [results, setResults] = useState<Club[]>([])
  const [searching, setSearching] = useState(false)
  const [joining, start] = useTransition()
  const t = useTranslations('Onboarding.search')
  const tSport = useTranslations('Sports')
  const show = useActionToast()

  useEffect(() => {
    const timer = setTimeout(async () => {
      setSearching(true)
      try {
        const r = await searchClubsAction(query, sport === 'all' ? undefined : sport)
        setResults(r.clubs)
      } finally {
        setSearching(false)
      }
    }, 350)
    return () => clearTimeout(timer)
  }, [query, sport])

  return (
    <div className="grid gap-5">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Icon
            name="search"
            className="absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            aria-label={t('nameLabel')}
            placeholder={t('placeholder')}
            className="field pl-12"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label={t('sportLabel')}
          value={sport}
          onChange={(e) => setSport(e.target.value)}
          className="field sm:w-auto"
        >
          <option value="all">{t('allSports')}</option>
          {SPORTS.map((v) => (
            <option key={v} value={v}>
              {tSport(v)}
            </option>
          ))}
        </select>
      </div>
      <ul className="needs" aria-busy={searching}>
        {results.map((c) => (
          <li key={c.id} style={sportStyle(c.sport)}>
            <SportBall sport={c.sport} size={52} />
            <span className="needs-words">
              <b>{c.name}</b>
              <small>{isSport(c.sport) ? tSport(c.sport) : c.sport}</small>
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={joining}
              onClick={() =>
                start(async () => {
                  const r = await joinClubAction(c.id)
                  if (r && !r.success) show(r)
                })
              }
            >
              {t('join')}
              <span className="sr-only">: {c.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {!searching && results.length === 0 && (
        <p className="rounded-panel bg-surface p-5" role="status">
          {t('empty')}
        </p>
      )}
      <button type="button" className="btn btn-secondary justify-self-start" onClick={onBack}>
        {t('back')}
      </button>
    </div>
  )
}
