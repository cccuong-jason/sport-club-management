'use client'

import { useTranslations } from 'next-intl'
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { AsideLink } from '@/components/layout/AsideLink'
import { CardRow } from '@/components/match/CardRow'
import { TONE_TEXT, type Tone } from '@/components/match/Tag'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import type { Point } from '@/lib/distance'
import { near } from '@/lib/home-map'
import { homeRow, openingDay } from '@/lib/home-row'
import { cn } from '@/lib/utils'
import { useViewerPosition } from '@/lib/viewer-position'
import type { AroundMapProps } from './AroundMap'

/*
 * Home under its hero (ADR 0059): the next seven days on a curved line, the games of the chosen
 * day, and a live map of the same games. Choosing a day only shows and hides cards the server
 * already drew, so nothing is fetched and the cards stay out of the client bundle. Labels that
 * depend on a date come from the server, so both sides render alike.
 */

// The map is far down the page and heavy: its chunk loads when it comes near the view.
const AroundMap = lazy(() =>
  import('./AroundMap').catch(() => ({
    // Offline or a failed deploy swap: the list above still has every game.
    default: MapFailed,
  })),
)

export type BoardOwn = {
  key: string
  sport: string
  time: string
  title: string
  /** The venue or place, when known. */
  place: string | null
  status: string
  tone: Tone
  cancelled: boolean
}

export type BoardDay = {
  key: string
  /** "Today" or the weekday. */
  weekday: string
  /** The day of the month. */
  day: number
  /** The full date for screen readers. */
  label: string
  /** The heading over the day's games: with places to take, and without. */
  heading: { open: string; day: string }
  /** The heading over the map. */
  around: string
  /** The day in the map's empty card. */
  name: string
  own: BoardOwn[]
  /** Games to join; null when the bounded list does not reach this day. */
  count: number | null
  /** Where to post a game for this day; null while the app has no such page. */
  postHref: string | null
}

export type BoardGame = {
  id: string
  day: string
  sport: string
  /** The viewer already holds a place in it: it stays, but is not one more game to join. */
  held: boolean
  /** There is a place the viewer can take now; a full game is only on the map here. */
  open: boolean
  time: string
  /** Its day in words, over a card shown among another day's. */
  date: string
  venue: string
  at: Point | null
  card: ReactNode
  /** The game's card on the map; null without a position. */
  pick: ReactNode
}

/** How far each day hangs below the line's ends, in pixels. */
const DIP = [0, 16, 25, 28, 25, 16, 0]

export function HomeBoard({
  days,
  games,
  sports,
  centre,
  footer,
  band,
}: {
  days: BoardDay[]
  games: BoardGame[]
  sports: AroundMapProps['sports']
  /** Where the map opens without a position. */
  centre: Point
  footer: ReactNode
  /** Between the row and the map. */
  band: ReactNode
}) {
  const t = useTranslations('Home')
  const me = useViewerPosition()
  const [selected, setSelected] = useState(() => openingDay(days, games))
  const strip = useRef<HTMLDivElement>(null)
  // On a phone the days scroll sideways: show the one that is open.
  useEffect(() => {
    const el = strip.current
    const open = el?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (el && open) el.scrollLeft = open.offsetLeft - (el.clientWidth - open.offsetWidth) / 2
  }, [])
  const day = days.find((d) => d.key === selected) ?? days[0]!
  const list = games.filter((g) => g.day === day.key)
  const row = homeRow(games, day.key)
  const dated = row.heading === 'week'

  /** Games to join that day; near the player once the browser knows where they are. */
  const countLine = (d: BoardDay) => {
    if (d.count === null) return t('week.unknown')
    if (d.count === 0) return t('week.none')
    if (!me) return t('week.count', { count: d.count })
    const count = games.filter((g) => g.day === d.key && !g.held && g.at && near(me, g.at)).length
    return count > 0 ? t('week.near', { count }) : t('week.nearNone')
  }

  return (
    <>
      <section aria-labelledby="week">
        <h2 id="week" className="sr-only">
          {t('week.title')}
        </h2>
        <div ref={strip} className="week-scroll">
          <div className="week" data-week>
            <svg className="week-line" viewBox="0 0 700 44" preserveAspectRatio="none" aria-hidden>
              <path d="M8 3Q350 60 692 3" />
            </svg>
            {days.map((d, i) => {
              const own = d.own[0]
              return (
                <button
                  key={d.key}
                  type="button"
                  aria-pressed={d.key === day.key}
                  onClick={() => setSelected(d.key)}
                  style={{ '--dip': `${DIP[i]}px` } as CSSProperties}
                  className="week-day"
                  data-own={own ? (own.cancelled ? 'cancelled' : 'mine') : undefined}
                >
                  <span className="sr-only">
                    {d.label}: {own ? `${own.title}, ${own.status}` : countLine(d)}
                  </span>
                  <span className="week-spot" aria-hidden>
                    <i />
                    {own && <SportBall sport={own.sport} size={84} />}
                  </span>
                  <span className="week-name" aria-hidden>
                    {d.weekday}
                  </span>
                  <b aria-hidden>{d.day}</b>
                  <small aria-hidden>
                    {own ? [own.time, own.place].filter(Boolean).join(', ') : countLine(d)}
                  </small>
                </button>
              )
            })}
          </div>
        </div>
        {day.own.length > 0 && (
          <ul className="grid gap-2 sm:grid-cols-2" data-own-list>
            {day.own.map((o) => (
              <li key={o.key} style={sportStyle(o.sport)} className="week-own">
                <SportBall sport={o.sport} size={44} />
                <span className="min-w-0 flex-1">
                  <span
                    className={cn('block truncate font-semibold', o.cancelled && 'line-through')}
                  >
                    {o.title}
                  </span>
                  <span className="block truncate text-sm">
                    {[o.time, o.place].filter(Boolean).join(', ')}
                  </span>
                </span>
                <span className={cn('shrink-0 text-sm font-semibold', TONE_TEXT[o.tone])}>
                  {o.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="joinable" className="min-w-0">
        <div className="home-head">
          <h2 id="joinable" className="section-title">
            {row.heading === 'week' ? t('games.week') : day.heading[row.heading]}
          </h2>
          <AsideLink href="/games">{t('games.all')}</AsideLink>
        </div>
        <p className="sr-only" role="status">
          {countLine(day)}
        </p>
        {row.full && row.list.length > 0 && <p className="mb-4">{t('games.full')}</p>}
        {row.list.length > 0 ? (
          <CardRow>
            {row.list.map((g) => (
              <li key={g.id} data-other-day={g.day !== day.key || undefined}>
                {dated && <p className="card-date">{g.date}</p>}
                {g.card}
              </li>
            ))}
          </CardRow>
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-card bg-surface p-6">
            <p>
              {day.count === null ? t('week.unknown') : t(row.full ? 'games.full' : 'games.empty')}
            </p>
            {day.postHref && (
              <Link href={day.postHref} className="btn btn-secondary">
                {t('week.post')}
              </Link>
            )}
          </div>
        )}
        {footer}
      </section>

      {band}

      <section aria-labelledby="around" className="min-w-0">
        <div className="home-head">
          <h2 id="around" className="section-title">
            {day.around}
          </h2>
        </div>
        <WhenNear className="around">
          <AroundMap
            day={day.key}
            games={list}
            sports={sports}
            centre={me ?? centre}
            me={me}
            dayName={day.name}
            postHref={day.postHref}
          />
        </WhenNear>
      </section>
    </>
  )
}

/** Holds its place (CSS), and draws its children once the reader is almost there. */
function WhenNear({ className, children }: { className: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (on || !box.current) return
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setOn(true), {
      rootMargin: '400px',
    })
    io.observe(box.current)
    return () => io.disconnect()
  }, [on])
  return (
    <div ref={box} className={className}>
      {on && <Suspense>{children}</Suspense>}
    </div>
  )
}

function MapFailed() {
  const t = useTranslations('GamesMap')
  return <p className="rounded-card bg-surface p-6">{t('mapUnavailable')}</p>
}
