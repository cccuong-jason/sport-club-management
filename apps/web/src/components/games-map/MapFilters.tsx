import { clsx as cn } from 'clsx'
import { SportIcon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'

/*
 * The Games map's filters (ADR 0055), server-rendered links: they work without JavaScript, and
 * the map island turns a click on an `a[data-nav="sport"|"day"]` into a soft navigation that
 * changes that one filter and keeps the current map view. Nothing here ships to the client.
 * Visual system v5: the sports are the shared `.chip`s (inverted when current), the days a flat
 * strip with the current day inverted.
 */

type Href = (next: { sport?: string | null; day?: string | null }) => string

export function SportChips({
  sports,
  current,
  href,
  label,
  allLabel,
  sportLabel,
}: {
  sports: string[]
  current: string | null
  href: Href
  label: string
  allLabel: string
  sportLabel: (id: string) => string
}) {
  return (
    <nav aria-label={label} className="-mx-3 overflow-x-auto px-3 [scrollbar-width:none]">
      <ul className="flex gap-1">
        {[null, ...sports].map((s) => {
          const on = current === s
          return (
            <li key={s ?? 'all'}>
              <a
                href={href({ sport: s })}
                data-nav="sport"
                aria-current={on ? 'page' : undefined}
                className={cn('chip', !on && 'bg-surface')}
              >
                {s && <SportIcon sport={s} className="size-4" />}
                {s ? sportLabel(s) : allLabel}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export type StripDay = { key: string; weekday: string; day: string; label: string }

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
      <ul className="flex overflow-x-auto bg-surface [scrollbar-width:none]">
        {[null, ...days].map((d) => {
          const on = current === (d?.key ?? null)
          return (
            <li key={d?.key ?? 'all'}>
              <a
                href={href({ day: d?.key ?? null })}
                data-nav="day"
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'flex h-12 min-w-12 flex-col items-center justify-center gap-0.5 whitespace-nowrap px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  on
                    ? 'bg-action text-action-foreground'
                    : 'text-muted-foreground hover:bg-surface-raised',
                )}
              >
                {d ? (
                  <>
                    {/* Named by what it shows (WCAG 2.5.3), the month for screen readers. */}
                    <span className="caps text-xs leading-none">{d.weekday}</span>
                    <b className={cn('numerals text-lg', !on && 'text-foreground')}>
                      {d.day}
                      <span className="sr-only">/{d.key.slice(5, 7)}</span>
                    </b>
                  </>
                ) : (
                  <b className={cn('caps text-sm', !on && 'text-foreground')}>{allLabel}</b>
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
  title,
  body,
  zoomOut,
  allDays,
  allSports,
  create,
}: {
  title: string
  body: string
  zoomOut: { href: string; label: string }
  allDays: { href: string; label: string } | null
  allSports: { href: string; label: string } | null
  create: { href: string; label: string }
}) {
  const secondary = 'btn btn-secondary'
  return (
    <div className="flex flex-col items-start gap-3 bg-surface px-4 py-5">
      <p className="font-semibold">{title}</p>
      <p className="text-sm text-muted-foreground">{body}</p>
      <div className="flex flex-wrap gap-2">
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
        <Link href={create.href} className="btn btn-primary">
          {create.label}
        </Link>
      </div>
    </div>
  )
}
