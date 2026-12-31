import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { DateBlock, Panel } from '@/components/layout/parts'
import { ClubLink } from '@/components/shell/ClubLink'
import { Link } from '@/i18n/routing'
import { STREAK_SPOTS } from '@/lib/last-match'

/*
 * The parts of the player's own page (ADR 0062), drawn by the server from words the page made.
 * Each is only there when it has something real to say.
 */

/** A line of "Needs you": its day, what it is about, and the one thing to do. */
export type NeedRow = {
  key: string
  kind: string
  date: Date
  /** It has been played: the strengths of who was there. */
  over?: boolean
  title: string
  note: string
  action: ReactNode
}

/** What waits for the player: the first on the pale sun, unless their next match waits there already. */
export function Needs({
  title,
  text,
  rows,
  calm,
  locale,
  now,
}: {
  title: string
  text: string
  rows: NeedRow[]
  calm?: boolean
  locale: string
  now: Date
}) {
  if (rows.length === 0) return null
  const list = (some: NeedRow[]) => (
    <ul className="needs">
      {some.map((r) => (
        <li key={r.key} data-need={r.kind}>
          <DateBlock date={r.date} locale={locale} now={now} state={r.over ? 'past' : undefined} />
          <span className="needs-words">
            <b>{r.title}</b>
            <small>{r.note}</small>
          </span>
          {r.action}
        </li>
      ))}
    </ul>
  )
  const first = calm ? rows : rows.slice(0, 1)
  return (
    <section aria-labelledby="needs" className="panels">
      <div className="panel" data-tone={calm ? undefined : 'attention'}>
        <h2 id="needs" className="panel-title">
          {title}
        </h2>
        <p className="panel-say">{text}</p>
        {list(first)}
      </div>
      {rows.length > first.length && <div className="panel">{list(rows.slice(first.length))}</div>}
    </section>
  )
}

export type WeekDayView = {
  key: string
  /** The weekday, short: seven stand side by side on a phone. */
  weekday: string
  today: boolean
  day: number
  /** The whole day in words, for screen readers. */
  say: string
  /** What is on: its time, or how many there are; null on a free day. */
  on: string | null
  /** Where, when it is one thing; a phone has no room for it. */
  place: string | null
  cancelled: boolean
  /** Its own page, the schedule for several things, or Games for a free day. */
  href: string
  /** The team whose page it is, when it is a team's. */
  clubId: string | null
}

/**
 * Seven days as one strip of a calendar (ADR 0078): the band with a dot a day, large and in the sun where
 * the player has something on, and under it the days; one with something on is a tinted sheet with its time.
 */
export function Week({
  title,
  text,
  days,
  activeClubId,
}: {
  title: string
  text: string
  days: WeekDayView[]
  activeClubId: string | null
}) {
  return (
    <Panel id="week" title={title} text={text} className="home-week">
      <ul className="week" data-week>
        {days.map((d) => {
          const body = (
            <>
              <span className="sr-only">{d.say}</span>
              <span className="week-band" aria-hidden>
                <i />
                {d.weekday}
              </span>
              <b aria-hidden>{d.day}</b>
              {d.on !== null && (
                <small aria-hidden>
                  {d.on}
                  {d.place && <span>{d.place}</span>}
                </small>
              )}
            </>
          )
          return (
            <li
              key={d.key}
              data-day={d.key}
              data-today={d.today || undefined}
              data-own={d.on === null ? undefined : d.cancelled ? 'cancelled' : 'mine'}
            >
              {d.clubId ? (
                <ClubLink
                  clubId={d.clubId}
                  activeClubId={activeClubId}
                  href={d.href}
                  className="week-day"
                >
                  {body}
                </ClubLink>
              ) : (
                <Link href={d.href} className="week-day">
                  {body}
                </Link>
              )}
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

export type MeProps = {
  name: string
  /** They have a player card. */
  hasCard: boolean
  /** Positions and level in words; empty without either. */
  line: string
  /** Matches in a row they showed up for, and what the next one makes of it. */
  streak: { count: number; line: string } | null
  last: { outcome: 'won' | 'drew' | 'lost'; score: string; teams: string } | null
}

/** The player in panels that end together: their card in short, their last result, their streak, their teams. */
export async function Me({
  name,
  hasCard,
  line,
  streak,
  last,
  children,
}: MeProps & { children?: ReactNode }) {
  const t = await getTranslations('Home.me')
  return (
    <section aria-label={t('label')} className="home-me" data-me>
      <Link href="/profile" className="panel me-card">
        <b className="panel-title">{name}</b>
        <span className="panel-text">{hasCard ? line : t('noCard')}</span>
        <em className="btn btn-secondary btn-small">{t(hasCard ? 'card' : 'create')}</em>
      </Link>
      {last && (
        <div className="panel me-last" data-last={last.outcome}>
          <h2 className="panel-title">{t(last.outcome)}</h2>
          <p className="me-score" data-score>
            {last.score}
          </p>
          <p className="panel-text">{last.teams}</p>
        </div>
      )}
      {streak && (
        <div className="panel me-streak" data-streak={streak.count}>
          <h2 className="panel-title">{t('streak', { count: streak.count })}</h2>
          <p className="panel-text">{streak.line}</p>
          <div className="me-streak-dots" aria-hidden>
            {Array.from({ length: Math.min(streak.count, STREAK_SPOTS - 1) }, (_, i) => (
              <i key={i} />
            ))}
            <i data-next />
          </div>
        </div>
      )}
      {children}
    </section>
  )
}
