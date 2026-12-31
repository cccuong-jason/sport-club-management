/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable; next/image would add client JS and a resize step for nothing */
import type { ReactNode } from 'react'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Icon } from '@/components/icons/Icon'
import { groundStyle } from '@/components/profile/ground'
import { Link } from '@/i18n/routing'
import { formatFullDate, formatWeekday, formatWeekdayName } from '@/lib/format'
import { cn } from '@/lib/utils'
import { sportArt } from '@/lib/sport-art'
import { vnDayKey } from '@/lib/week'

/*
 * The shared parts of a page (DESIGN.md section 5, ADR 0078; CSS in styles/layout.css): `Stage`,
 * `Panel`, `Dock`, and in them `StatRow`, `DateBlock` and `Segmented`. Buttons are `.btn` with one of
 * four looks (styles/match.css). No server or client code: words come in as props.
 */

/**
 * One panel, one job. `tone`: `attention` waits for the player, `past` is over or called off. `flush`
 * lets a picture fill it; its words then stand in a `.panel-in`.
 */
export function Panel({
  id,
  title,
  aside,
  tone,
  flush,
  className,
  children,
}: {
  /** With a title: the id of its heading, which names the panel. */
  id?: string
  title?: ReactNode
  /** On the title's right: a `.panel-key` (one short urgent fact) or a small supporting button. */
  aside?: ReactNode
  tone?: 'attention' | 'past'
  flush?: boolean
  className?: string
  children?: ReactNode
}) {
  return (
    <section
      aria-labelledby={title && id ? id : undefined}
      data-tone={tone}
      data-flush={flush || undefined}
      className={cn('panel', className)}
    >
      {title && (
        <div className="panel-head">
          <h2 id={id} className="panel-title">
            {title}
          </h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  )
}

/**
 * What the page is about, edge to edge at its top: the sport's court and ball, the giant time (the one
 * slanted text of the page), a line and the title. With `back` it is a page about one thing: on a
 * phone it stands in for the top bar and the navigation. Panels after it (`.panels` or `.with-dock`) overlap it.
 */
export function Stage({
  sport,
  off = false,
  back,
  action,
  figures,
  kick,
  line,
  title,
  titleId,
}: {
  /** A sport id; its picture and colour. */
  sport: string
  /** Called off or over: no colour left. */
  off?: boolean
  back?: { href: string; label: string }
  /** One `.stage-button` on the right (share). */
  action?: ReactNode
  /** Drawn people (a team) on the sport's flat ground, instead of its court and ball. */
  figures?: ReactNode
  kick?: ReactNode
  line?: ReactNode
  title: ReactNode
  titleId?: string
}) {
  const { plate } = sportArt(sport)
  return (
    <section
      aria-labelledby={titleId}
      data-detail={back ? '' : undefined}
      data-off={off || undefined}
      data-figures={figures ? '' : undefined}
      style={figures ? { ...sportStyle(sport), ...groundStyle(sport) } : sportStyle(sport)}
      className="stage bleed"
    >
      {!figures && plate && (
        <img
          src={plate.src}
          srcSet={plate.srcSet}
          sizes="(max-width: 460px) 460px, 100vw"
          width={plate.width}
          height={plate.height}
          alt=""
          fetchPriority="high"
          className="stage-picture"
        />
      )}
      {figures ? (
        <div className="stage-figures" aria-hidden>
          {figures}
        </div>
      ) : (
        <SportBall sport={sport} size={220} />
      )}
      {back && (
        <div className="stage-bar">
          <Link href={back.href} className="stage-button">
            <Icon name="back" />
            <span className="sr-only">{back.label}</span>
          </Link>
          {action}
        </div>
      )}
      <div className="stage-words">
        {kick !== undefined && (
          <p className="stage-kick" data-kick>
            {kick}
          </p>
        )}
        {line && <p className="stage-line">{line}</p>}
        <h1 id={titleId} className="stage-title">
          {title}
        </h1>
      </div>
    </section>
  )
}

/**
 * The one main action of a page: a bar at a phone's lower edge, a sticky side panel from 1024px. Put it
 * last in a `.with-dock`, after the `.panels`. `fact` is what the action costs or stands for; what
 * only the side panel has room for wears `.dock-more`.
 */
export function Dock({
  label,
  fact,
  children,
}: {
  /** Its name for a screen reader. */
  label: string
  fact?: { value: ReactNode; label: ReactNode }
  children: ReactNode
}) {
  return (
    <aside aria-label={label} className="dock">
      {fact && (
        <p className="dock-fact">
          <span>{fact.label}</span>
          <b>{fact.value}</b>
        </p>
      )}
      {children}
    </aside>
  )
}

/** Two to four big numbers side by side. Leave out what has no data. */
export function StatRow({
  label,
  stats,
}: {
  label: string
  stats: { label: string; value: ReactNode }[]
}) {
  return (
    <dl aria-label={label} className="stat-row">
      {stats.map((s) => (
        <div key={s.label}>
          <dt>{s.label}</dt>
          <dd>{s.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The day of a row: the weekday (or `label`, "Today") over the date's number, the whole date for a
 * screen reader.
 */
export function DateBlock({
  date,
  locale,
  label,
}: {
  date: Date
  locale: string
  label?: string | null
}) {
  // An English weekday in full is wider than the block.
  const weekday = locale === 'en' ? formatWeekday(date, locale) : formatWeekdayName(date, locale)
  return (
    <span className="date-block">
      <span className="sr-only">{formatFullDate(date, locale)}</span>
      <span aria-hidden>{label ?? weekday}</span>
      <b aria-hidden>{Number(vnDayKey(date).slice(8))}</b>
    </span>
  )
}

/**
 * One of two to four views. Links by default; in a client part give `onPick` and it is a row of toggle
 * buttons. `on="attention"` is its look on the sun, behind the player card.
 */
export function Segmented<Id extends string>({
  label,
  options,
  current,
  onPick,
  on,
}: {
  label: string
  options: { id: Id; label: ReactNode; href?: string }[]
  current: Id
  onPick?: (id: Id) => void
  on?: 'attention'
}) {
  const inner = options.map((o) =>
    onPick ? (
      <button key={o.id} type="button" aria-pressed={o.id === current} onClick={() => onPick(o.id)}>
        {o.label}
      </button>
    ) : (
      <Link key={o.id} href={o.href!} aria-current={o.id === current ? 'page' : undefined}>
        {o.label}
      </Link>
    ),
  )
  return onPick ? (
    <div role="group" aria-label={label} data-on={on} className="segmented">
      {inner}
    </div>
  ) : (
    <nav aria-label={label} data-on={on} className="segmented">
      {inner}
    </nav>
  )
}
