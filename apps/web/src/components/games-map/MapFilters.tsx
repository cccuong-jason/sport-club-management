import type { ReactNode } from 'react'
import { Link } from '@/i18n/routing'

/*
 * The Games map's filters (ADR 0055), server-rendered links: they work without JavaScript, and
 * the map island turns a click on an `a[data-nav="sport"|"day"]` into a soft navigation that
 * changes that one filter and keeps the current map view. Nothing here ships to the client.
 * The sports are the ball row (SportRow), whose badges follow the map's view.
 */

type Href = (next: { sport?: string | null; day?: string | null }) => string

export type StripDay = {
  key: string
  weekday: string
  day: string
  /** Shown when the day does not follow the one before it. */
  month: string | null
  label: string
}

export function DateStrip({
  days,
  current,
  href,
  label,
  allLabel,
  className,
}: {
  days: StripDay[]
  current: string | null
  href: Href
  label: string
  allLabel: string
  className?: string
}) {
  return (
    <nav aria-label={label} className={className}>
      <ul className="date-strip">
        {[null, ...days].map((d) => {
          const on = current === (d?.key ?? null)
          return (
            <li key={d?.key ?? 'all'}>
              <a
                href={href({ day: d?.key ?? null })}
                data-nav="day"
                aria-current={on ? 'page' : undefined}
              >
                {d ? (
                  <>
                    {/* Named by what it shows (WCAG 2.5.3), the month for screen readers. */}
                    <span>{d.weekday}</span>
                    <b>
                      {d.day}
                      {d.month ? (
                        `/${d.month}`
                      ) : (
                        <span className="sr-only">/{d.key.slice(5, 7)}</span>
                      )}
                    </b>
                  </>
                ) : (
                  <b>{allLabel}</b>
                )}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * No game in view: zoom out (a link to a wider box; the map island zooms instead), drop the
 * day or the sport, or create a game.
 */
export function EmptyArea({
  figure,
  title,
  body,
  zoomOut,
  allDays,
  allSports,
  create,
}: {
  /** A drawing over the words. */
  figure: ReactNode
  /** Only what the list's heading does not say: which day is empty. */
  title: string | null
  body: string
  zoomOut: { href: string; label: string }
  allDays: { href: string; label: string } | null
  allSports: { href: string; label: string } | null
  create: { href: string; label: string }
}) {
  const secondary = 'btn btn-secondary'
  return (
    <div className="map-empty">
      {figure}
      {title && <p className="deck-title whitespace-normal">{title}</p>}
      <p className="lead">{body}</p>
      <div>
        <Link href={create.href} className="btn btn-primary">
          {create.label}
        </Link>
        <a href={zoomOut.href} data-map-zoom-out className={secondary}>
          {zoomOut.label}
        </a>
        {allDays && (
          <a href={allDays.href} data-nav="day" className={secondary}>
            {allDays.label}
          </a>
        )}
        {allSports && (
          <a href={allSports.href} data-nav="sport" className={secondary}>
            {allSports.label}
          </a>
        )}
      </div>
    </div>
  )
}
