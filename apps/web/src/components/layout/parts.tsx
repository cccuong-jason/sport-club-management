/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable; next/image would add client JS and a resize step for nothing */
import type { ReactNode } from 'react'
import { sportStyle } from '@/components/sport-art/SportArt'
import { Icon } from '@/components/icons/Icon'
import { groundStyle } from '@/components/profile/ground'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
import { Link } from '@/i18n/routing'
import { formatFullDate, formatWeekdayName } from '@/lib/format'
import { cn } from '@/lib/utils'
import { sportArt } from '@/lib/sport-art'
import { vnDayKey, vnWeekday } from '@/lib/week'
import en from '@/messages/en.json'
import vi from '@/messages/vi.json'

/*
 * The shared parts of a page (DESIGN.md section 5, ADR 0078; CSS in styles/layout.css): `Stage`,
 * `GroundHead`, `Panel`, `Dock`, and in them `StatRow`, `DateBlock` and `Segmented`. Buttons are `.btn`
 * with one of four looks (styles/match.css), a field is `.field`. No server or client code: words come
 * in as props. A page has one lead sentence, under its title; a panel with a title has one sentence of
 * its own (`text`), unless that would only repeat what is in it.
 */

/**
 * One panel, one job. `tone`: `attention` waits for the player, `past` is over or called off. `flush`
 * lets a picture fill it; its words then stand in a `.panel-in`. With `page` it is the first panel of a
 * page about one thing: its title is the page's, its `text` the lead sentence.
 */
export function Panel({
  id,
  title,
  text,
  page = false,
  aside,
  tone,
  flush,
  className,
  children,
}: {
  /** With a title: the id of its heading, which names the panel. */
  id?: string
  title?: ReactNode
  /** Under the title: what the panel is for, or what happens next. */
  text?: ReactNode
  page?: boolean
  /** On the title's right: a `.panel-key` (one short urgent fact) or a small supporting button. */
  aside?: ReactNode
  tone?: 'attention' | 'past'
  flush?: boolean
  className?: string
  children?: ReactNode
}) {
  const Heading = page ? 'h1' : 'h2'
  return (
    <section
      aria-labelledby={title && id ? id : undefined}
      data-tone={tone}
      data-flush={flush || undefined}
      className={cn('panel', className)}
    >
      {title && (
        <div className="panel-head">
          <Heading id={id} className={page ? 'panel-title page-name' : 'panel-title'}>
            {title}
          </Heading>
          {aside}
        </div>
      )}
      {text && <p className={page ? 'lead' : 'panel-say'}>{text}</p>}
      {children}
    </section>
  )
}

/** The page's title on the ground, its lead sentence, and one supporting button on the right. */
export function GroundHead({
  back,
  title,
  lead,
  children,
}: {
  /** The page that led here. */
  back?: { href: string; label: string }
  title: ReactNode
  /** The person's situation now, in one sentence. */
  lead?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="ground-head">
      {back && (
        <Link href={back.href} className="ground-back">
          <Icon name="back" />
          <span className="sr-only">{back.label}</span>
        </Link>
      )}
      <h1>{title}</h1>
      {children}
      {lead && <p className="lead">{lead}</p>}
    </div>
  )
}

/**
 * What the page is about, edge to edge at its top, low and dark: the sport's court, the giant time (the
 * one slanted text of the page), a line, and the day's sheet. With `back` it is a page about one thing:
 * on a phone it stands in for the top bar and the navigation. Panels after it (`.panels` or
 * `.with-dock`) overlap it. A game's title and lead stand in the first panel (`Panel page`); then leave
 * `title` out here and give `titleId`, the id of that heading.
 */
export function Stage({
  sport,
  off = false,
  picture,
  low = false,
  back,
  action,
  figures,
  day,
  kick,
  line,
  title,
  titleId,
  lead,
}: {
  /** A sport id; its picture and colour. Null only with a `picture`. */
  sport: string | null
  /** Called off or over: no colour left. */
  off?: boolean
  /** On the player's own pages: a drawn `<Court>` and, in a `.stage-figure`, who stands on it. */
  picture?: ReactNode
  /** Only a bar with `back` and the `line`, for a page whose words all stand in its panels. */
  low?: boolean
  back?: { href: string; label: string }
  /** One `.stage-button` on the right (share). */
  action?: ReactNode
  /** Drawn people (a team) on the sport's flat ground, instead of its court and ball. */
  figures?: ReactNode
  /** A `<DateBlock large />`. */
  day?: ReactNode
  kick?: ReactNode
  line?: ReactNode
  title?: ReactNode
  titleId?: string
  lead?: ReactNode
}) {
  const { plate } = sportArt(sport)
  return (
    <section
      aria-labelledby={titleId}
      data-detail={back ? '' : undefined}
      data-off={off || undefined}
      data-drawn={picture ? '' : undefined}
      data-stage={picture ? '' : undefined}
      data-low={low || undefined}
      data-figures={figures ? '' : undefined}
      style={figures && sport ? { ...sportStyle(sport), ...groundStyle(sport) } : sportStyle(sport)}
      className="stage bleed"
    >
      {picture}
      {!picture && !figures && plate && (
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
      {figures && (
        <div className="stage-figures" aria-hidden>
          {figures}
        </div>
      )}
      {back && (
        <div className="stage-bar">
          <Link href={back.href} className="stage-button">
            <Icon name="back" />
            <span className="sr-only">{back.label}</span>
          </Link>
          {low && line && <p className="stage-line">{line}</p>}
          {action}
        </div>
      )}
      {!low && (
        <div className="stage-row">
          <div className="stage-words">
            {kick !== undefined && (
              <p className="stage-kick" data-kick>
                {kick}
              </p>
            )}
            {line && <p className="stage-line">{line}</p>}
            {title && (
              <h1 id={titleId} className="stage-title">
                {title}
              </h1>
            )}
            {lead && <p className="lead">{lead}</p>}
          </div>
          {day}
        </div>
      )}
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

/** The seven days of the week as dots, Monday first, `date`'s own larger; inside an `svg`. */
export function DayDots({ date }: { date: Date }) {
  return (
    <>
      <path className="sheet-dots" d="M14 9.5H56.1" />
      <circle className="sheet-dot" cx={7 + 7 * vnWeekday(date)} cy="9.5" r="2.9" />
    </>
  )
}

/**
 * A day as a sheet of a tear-off calendar: a band with the week's dots and the weekday's name, and the
 * number. Today's band is tomato, a corner folds up where the viewer has said yes (`accepted`), what is
 * over or called off (`past`) is torn off. The state is also in words beside it: here is only the date.
 */
export function DateBlock({
  date,
  locale,
  now,
  state,
  large = false,
}: {
  date: Date
  locale: string
  /** The server's clock: which day is today. */
  now: Date
  state?: 'accepted' | 'past'
  /** On a stage. */
  large?: boolean
}) {
  const past = state === 'past'
  const today = !past && vnDayKey(date) === vnDayKey(now)
  const number = Number(vnDayKey(date).slice(8))
  const word = !today
    ? formatWeekdayName(date, locale)
    : locale === 'en'
      ? en.Dates.today
      : vi.Dates.today
  return (
    <svg
      role="img"
      aria-label={formatFullDate(date, locale)}
      viewBox="2 0 69 84"
      data-day={past ? 'past' : today ? 'today' : undefined}
      className={large ? 'date-block date-block-large' : 'date-block'}
    >
      {past ? (
        <path
          className="sheet"
          d="M4 14Q4 2 16 2H54Q66 2 66 14V70L60 74 54 69 47 75 40 71 33 77 26 72 19 78 12 74 4 79Z"
        />
      ) : (
        <>
          <path className="sheet-3" d="M7 20H69V72Q69 76 65 76.5L12 82Q7 82.5 7 78Z" />
          <path className="sheet-2" d="M5.5 18H67.5V70Q67.5 74 63.5 74.5L10 80.4Q5.5 81 5.5 76Z" />
          <path
            className="sheet"
            d={
              state === 'accepted'
                ? 'M4 14Q4 2 16 2H54Q66 2 66 14V54L47 74.3 9 78.6Q4 79 4 74Z'
                : 'M4 14Q4 2 16 2H54Q66 2 66 14V68Q66 72 62 72.6L9 78.6Q4 79 4 74Z'
            }
          />
          {state === 'accepted' && (
            <path className="sheet-fold" d="M66 54L47 74.3Q49 61 52 58 56 54.5 66 54Z" />
          )}
        </>
      )}
      <path className="sheet-band" d="M4 14Q4 2 16 2H54Q66 2 66 14V31H4Z" />
      <DayDots date={date} />
      <text className="sheet-weekday" data-long={word.length > 8 || undefined} x="35" y="25.5">
        {word}
      </text>
      <text className="sheet-number" x={state !== 'accepted' ? 35 : number > 9 ? 28.5 : 32} y="63">
        {number}
      </text>
    </svg>
  )
}

/**
 * One of two to four views, on a rubber track (ADR 0092). Links by default; in a client part give `onPick` and it
 * is a row of toggle buttons.
 */
export function Segmented<Id extends string>({
  label,
  options,
  current,
  onPick,
  grid,
}: {
  label: string
  options: { id: Id; label: ReactNode; href?: string }[]
  current: Id
  onPick?: (id: Id) => void
  /** Its CSS puts it in several rows. */
  grid?: boolean
}) {
  return (
    <RubberTrack
      as={onPick ? 'div' : 'nav'}
      role={onPick && 'group'}
      aria-label={label}
      touch={grid ? undefined : 'x'}
      className="rubber-bar segmented"
    >
      {options.map((o) =>
        onPick ? (
          <button
            key={o.id}
            type="button"
            className={RUBBER_SLOT}
            aria-pressed={o.id === current}
            onClick={() => onPick(o.id)}
          >
            {o.label}
          </button>
        ) : (
          <Link
            key={o.id}
            href={o.href!}
            className={RUBBER_SLOT}
            aria-current={o.id === current ? 'page' : undefined}
          >
            {o.label}
          </Link>
        ),
      )}
    </RubberTrack>
  )
}
