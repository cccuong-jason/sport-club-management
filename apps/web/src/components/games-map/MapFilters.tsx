import { clsx as cn } from 'clsx'
import { Link } from '@/i18n/routing'
import { sportBg } from './sport-style'

/*
 * The Games map's filters (ADR 0055), server-rendered links: they work without JavaScript, and
 * the map island turns a click on an `a[data-nav="sport"|"day"]` into a soft navigation that
 * changes that one filter and keeps the current map view. Nothing here ships to the client.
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
      <ul className="flex gap-1.5">
        {[null, ...sports].map((s) => {
          const on = current === s
          return (
            <li key={s ?? 'all'}>
              <a
                href={href({ sport: s })}
                data-nav="sport"
                aria-current={on ? 'true' : undefined}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm font-semibold shadow-float transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  on
                    ? 'border-foreground bg-foreground text-background'
                    : 'bg-card/95 hover:bg-muted',
                )}
              >
                {s && (
                  <span
                    aria-hidden
                    className={cn('size-2.5 rounded-full ring-1 ring-background', sportBg(s))}
                  />
                )}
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
      <ul className="flex gap-1 overflow-x-auto rounded-md border bg-card/95 p-1 shadow-float [scrollbar-width:none]">
        {[null, ...days].map((d) => {
          const on = current === (d?.key ?? null)
          return (
            <li key={d?.key ?? 'all'}>
              <a
                href={href({ day: d?.key ?? null })}
                data-nav="day"
                aria-current={on ? 'true' : undefined}
                className={cn(
                  'flex h-11 min-w-11 flex-col items-center justify-center whitespace-nowrap rounded px-2 text-[11px] leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  on ? 'bg-action text-action-foreground' : 'text-muted-foreground hover:bg-muted',
                )}
              >
                {d ? (
                  <>
                    {/* Named by what it shows (WCAG 2.5.3), the month for screen readers. */}
                    <span>{d.weekday}</span>
                    <b className={cn('text-sm tabular-nums', !on && 'text-foreground')}>
                      {d.day}
                      <span className="sr-only">/{d.key.slice(5, 7)}</span>
                    </b>
                  </>
                ) : (
                  <b className={cn('text-xs', !on && 'text-foreground')}>{allLabel}</b>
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
  const secondary =
    'inline-flex h-9 items-center rounded-md border px-3 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <div className="flex flex-col items-start gap-3 border border-dashed px-4 py-5">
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
        <Link
          href={create.href}
          className="inline-flex h-9 items-center rounded-md bg-action px-3 text-sm font-semibold text-action-foreground hover:bg-action/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          {create.label}
        </Link>
      </div>
    </div>
  )
}
