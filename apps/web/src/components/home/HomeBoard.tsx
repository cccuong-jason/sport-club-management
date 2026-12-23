'use client'

import { useTranslations } from 'next-intl'
import { useState, type ReactNode } from 'react'
import { AsideLink } from '@/components/layout/AsideLink'
import { TONE_TEXT, type Tone } from '@/components/match/Tag'
import { Link } from '@/i18n/routing'
import { cn } from '@/lib/utils'

/*
 * Home under its hero (ADR 0059): the next seven days, and the games of the selected day. Choosing a day or a filter only shows and hides cards the server already
 * drew, so nothing is fetched and the cards stay out of the client bundle. Labels that depend on
 * a date come from the server, so both sides render alike.
 */

export type BoardOwn = {
  key: string
  sport: string
  time: string
  title: string
  status: string
  tone: Tone
  cancelled: boolean
}

export type BoardDay = {
  key: string
  /** "Today" or the short weekday. */
  weekday: string
  /** The day of the month. */
  day: number
  /** The full date for screen readers. */
  label: string
  /** The day in the list's heading: "tonight", "tomorrow", "T5 24/12". */
  heading: string
  own: BoardOwn[]
  /** Games to join; null when the bounded list does not reach this day. */
  count: number | null
  earliest: string | null
  /** Where to post a game for this day; null while the app has no such page. */
  postHref: string | null
}

export type BoardGame = {
  id: string
  day: string
  sport: string
  format: string
  price: number
  fits: boolean
  card: ReactNode
}

type Option = { id: string; label: string }

const SHOWN = 9

export function HomeBoard({
  days,
  games,
  sports,
  formats,
  priceCap,
  hasLevel,
  footer,
}: {
  days: BoardDay[]
  games: BoardGame[]
  sports: Option[]
  formats: Option[]
  /** "Under 80K a player"; null when it would not separate the games. */
  priceCap: { amount: number; label: string } | null
  hasLevel: boolean
  footer: ReactNode
}) {
  const t = useTranslations('Home')
  const [selected, setSelected] = useState(days[0]!.key)
  const [sport, setSport] = useState<string | null>(null)
  const [format, setFormat] = useState<string | null>(null)
  const [cheap, setCheap] = useState(false)
  const [fits, setFits] = useState(false)
  const day = days.find((d) => d.key === selected) ?? days[0]!
  const ofDay = games.filter((g) => g.day === day.key)
  const list = ofDay.filter(
    (g) =>
      (!sport || g.sport === sport) &&
      (!format || g.format === format) &&
      (!cheap || !priceCap || g.price < priceCap.amount) &&
      (!fits || g.fits),
  )

  const countLine = (d: BoardDay) =>
    d.count === null
      ? t('week.unknown')
      : d.count === 0
        ? t('week.none')
        : t('week.count', { count: d.count })

  const chip = (label: string, on: boolean, toggle: () => void) => (
    <button key={label} type="button" aria-pressed={on} onClick={toggle} className="chip">
      {label}
    </button>
  )

  return (
    <div className="flex flex-col gap-6 lg:gap-9">
      <section aria-labelledby="week" className="mt-5 min-w-0">
        <div className="mb-3 flex min-h-6 items-center justify-between gap-4">
          <h2 id="week" className="caps text-sm text-muted-foreground">
            {t('week.title')}
          </h2>
          <AsideLink href="/games/mine">{t('week.month')}</AsideLink>
        </div>

        {/* A square marks the player's own day, a number the games to join. */}
        <ul className="flex gap-[3px]" data-week="strip">
          {days.map((d) => {
            const first = d.own[0]
            const on = d.key === day.key
            return (
              <li key={d.key} className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSelected(d.key)}
                  className={cn(
                    'flex h-16 w-full flex-col items-center justify-center gap-0.5',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                    on ? 'bg-action text-action-foreground' : 'bg-surface',
                  )}
                >
                  <span className="sr-only">
                    {d.label}: {first ? `${first.title}, ${first.status}` : countLine(d)}
                  </span>
                  <span
                    aria-hidden
                    className={cn('caps text-xs leading-none', !on && 'text-muted-foreground')}
                  >
                    {d.weekday}
                  </span>
                  <span aria-hidden className="numerals text-xl">
                    {d.day}
                  </span>
                  {first ? (
                    <span
                      aria-hidden
                      data-dot={first.cancelled ? 'cancelled' : 'mine'}
                      className={cn(
                        'my-[3px] size-1.5',
                        on ? 'bg-current' : first.cancelled ? 'bg-danger' : 'bg-success',
                      )}
                    />
                  ) : (
                    <span
                      aria-hidden
                      className={cn(
                        'caps h-3 text-xs leading-none',
                        !on && 'text-muted-foreground',
                      )}
                    >
                      {d.count ?? ''}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
        {day.own.length > 0 && (
          <ul className="mt-2 space-y-1">
            {day.own.map((o) => (
              <li key={o.key} className="flex items-center gap-3 bg-surface px-3 py-2">
                <OwnLine own={o} more={0} />
                <span className={cn('caps ml-auto shrink-0 text-[0.8125rem]', TONE_TEXT[o.tone])}>
                  {o.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="joinable" className="min-w-0">
        <div className="mb-3 flex min-h-6 items-center justify-between gap-4">
          <h2 id="joinable" className="caps min-w-0 text-[0.9375rem]">
            {t('games.title', { day: day.heading })}
          </h2>
          <AsideLink href="/games">{t('games.all')}</AsideLink>
        </div>

        {games.length > 0 && (
          <div
            role="group"
            aria-label={t('games.filters')}
            className="-mx-4 mb-3.5 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0 [&::-webkit-scrollbar]:hidden"
          >
            {sports.length > 1 &&
              sports.map((s) =>
                chip(s.label, sport === s.id, () => setSport(sport === s.id ? null : s.id)),
              )}
            {formats.length > 1 &&
              formats.map((f) =>
                chip(f.label, format === f.id, () => setFormat(format === f.id ? null : f.id)),
              )}
            {priceCap && chip(priceCap.label, cheap, () => setCheap(!cheap))}
            {hasLevel && chip(t('games.fits'), fits, () => setFits(!fits))}
          </div>
        )}

        <p className="sr-only" role="status">
          {t('week.count', { count: list.length })}
        </p>
        {list.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3" data-games>
            {list.slice(0, SHOWN).map((g) => (
              <li key={g.id}>{g.card}</li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-surface px-4 py-4 text-sm">
            <p className="text-muted-foreground">
              {ofDay.length > 0
                ? t('games.noMatch')
                : day.count === null
                  ? t('week.unknown')
                  : t('games.empty')}
            </p>
            {ofDay.length === 0 && day.postHref && (
              <Link href={day.postHref} className="btn btn-secondary">
                {t('week.post')}
              </Link>
            )}
          </div>
        )}
        {footer}
      </section>
    </div>
  )
}

function OwnLine({ own, more }: { own: BoardOwn; more: number }) {
  return (
    <span
      className={cn(
        'min-w-0 text-sm font-semibold leading-snug',
        own.cancelled && 'text-muted-foreground line-through',
      )}
    >
      <span className="block truncate">{own.title}</span>
      <span className="numerals text-base tracking-[0.04em]">
        {own.time}
        {more > 0 && <span className="text-muted-foreground"> +{more}</span>}
      </span>
    </span>
  )
}
