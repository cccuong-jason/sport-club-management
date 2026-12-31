import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { Panel } from '@/components/layout/parts'
import { ClubLink } from '@/components/shell/ClubLink'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { STREAK_SPOTS } from '@/lib/last-match'
import { sportArt } from '@/lib/sport-art'

/*
 * The parts of the player's own page (ADR 0062), drawn by the server from words the page made.
 * Each is only there when it has something real to say.
 */

/** A line of "Needs you": what it is about, and the one thing to do. */
export type NeedRow = {
  key: string
  kind: string
  sport: string
  title: string
  note: string
  action: ReactNode
}

/** What waits for the player: the first on the sun, unless their next match waits there already. */
export function Needs({ title, rows, calm }: { title: string; rows: NeedRow[]; calm?: boolean }) {
  if (rows.length === 0) return null
  const list = (some: NeedRow[]) => (
    <ul className="needs">
      {some.map((r) => (
        <li key={r.key} style={sportStyle(r.sport)} data-need={r.kind}>
          <SportBall sport={r.sport} size={52} />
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
  /** What stands under the date. */
  line: string
  /** The sport of what is on; null on a free day. */
  sport: string | null
  cancelled: boolean
  /** Its own page, the schedule for several things, or Games for a free day. */
  href: string
  /** The team whose page it is, when it is a team's. */
  clubId: string | null
}

/** Seven days in a row: a ball where the player has something on, a dot on a free day. */
export function Week({
  title,
  days,
  activeClubId,
}: {
  title: string
  days: WeekDayView[]
  activeClubId: string | null
}) {
  return (
    <Panel id="week" title={title} className="home-week">
      <ul className="week" data-week>
        {days.map((d) => {
          const body = (
            <>
              <span className="sr-only">{d.say}</span>
              <span className="week-name" aria-hidden>
                {d.weekday}
              </span>
              <b aria-hidden>{d.day}</b>
              <span className="week-spot" aria-hidden>
                {d.sport ? <SportBall sport={d.sport} size={52} /> : <i />}
              </span>
              <small aria-hidden>{d.line}</small>
            </>
          )
          return (
            <li
              key={d.key}
              data-day={d.key}
              data-today={d.today || undefined}
              data-own={d.sport === null ? undefined : d.cancelled ? 'cancelled' : 'mine'}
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

/** Who is asked for next: the shape of the thing, dashed. */
const ASK = 'M-7 -5C-7 -14 8 -14 8 -5C8 1 0 1 0 8M0 17V17.1'

export type MeProps = {
  sport: string | null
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
  sport,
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
        <SportBall sport={sport ?? 'football'} size={88} />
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
          {sport && sportArt(sport).ball && (
            <div className="me-balls" aria-hidden>
              {Array.from({ length: Math.min(streak.count, STREAK_SPOTS - 1) }, (_, i) => (
                <SportBall key={i} sport={sport} size={52} />
              ))}
              <svg viewBox="-50 -50 100 100" data-next-ball>
                <circle r={46} strokeDasharray="7.6 6.85" />
                <path d={ASK} />
              </svg>
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  )
}
