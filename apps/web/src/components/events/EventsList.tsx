'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Panel, Segmented } from '@/components/layout/parts'
import { Field } from '@/components/play/Field'
import { EventRow } from './EventRow'

export interface EventListItem {
  id: string
  title: string
  type: 'match' | 'training'
  /** ISO timestamp */
  date: string
  startTime: string | null
  endTime: string | null
  location?: string | null
}

const TYPES = ['all', 'match', 'training'] as const
/** So many past ones at first; the rest on request. */
const PAST_FIRST = 8

/** What is coming up, soonest first, then what is over, latest first; found by words and by kind. */
export function EventsList({
  events,
  sport,
  now,
}: {
  events: EventListItem[]
  /** The club's. */
  sport: string
  /** The server's clock (ISO), so both sides agree on what is over. */
  now: string
}) {
  const t = useTranslations('Events')
  const tl = useTranslations('Lead.team')
  const locale = useLocale()
  const [search, setSearch] = useState('')
  const [type, setType] = useState<(typeof TYPES)[number]>('all')
  const [allPast, setAllPast] = useState(false)

  const q = search.trim().toLowerCase()
  const found = events
    .filter(
      (e) =>
        (type === 'all' || e.type === type) &&
        (!q || e.title.toLowerCase().includes(q) || e.location?.toLowerCase().includes(q)),
    )
    .sort((a, b) => a.date.localeCompare(b.date))
  const upcoming = found.filter((e) => e.date >= now)
  const past = found.filter((e) => e.date < now).reverse()
  const rows = (list: EventListItem[]) => (
    <ul className="game-rows">
      {list.map((e) => (
        <EventRow
          key={e.id}
          href={`/events/${e.id}`}
          sport={sport}
          type={e.type}
          startsAt={new Date(e.date)}
          startTime={e.startTime}
          endTime={e.endTime}
          title={e.title}
          place={e.location}
          locale={locale}
          now={new Date(now)}
        />
      ))}
    </ul>
  )

  return (
    <>
      {events.length > 0 && (
        <Panel>
          <Field
            type="search"
            label={t('list.search')}
            placeholder={t('list.searchHint')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="mt-3">
            <Segmented
              label={t('list.typePlaceholder')}
              options={TYPES.map((id) => ({
                id,
                label: id === 'all' ? t('list.allTypes') : t(`type.${id}`),
              }))}
              current={type}
              onPick={setType}
            />
          </div>
        </Panel>
      )}
      {found.length === 0 && events.length > 0 && (
        <Panel>
          <p className="panel-note mt-0">{t('list.empty')}</p>
        </Panel>
      )}
      {upcoming.length > 0 && (
        <Panel id="upcoming" title={t('list.upcoming')} text={tl('upcoming')}>
          {rows(upcoming)}
        </Panel>
      )}
      {past.length > 0 && (
        <Panel id="past" title={t('list.past')} tone="past" text={tl('past')}>
          {rows(allPast ? past : past.slice(0, PAST_FIRST))}
          {!allPast && past.length > PAST_FIRST && (
            <div className="panel-act">
              <button
                type="button"
                className="btn btn-quiet btn-small"
                onClick={() => setAllPast(true)}
              >
                {t('list.morePast', { count: past.length - PAST_FIRST })}
              </button>
            </div>
          )}
        </Panel>
      )}
    </>
  )
}
