import { ChevronRight } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import type { CSSProperties, ReactNode } from 'react'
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

export function Needs({ title, rows }: { title: string; rows: NeedRow[] }) {
  if (rows.length === 0) return null
  return (
    <section aria-labelledby="needs" className="home-needs">
      <h2 id="needs" className="section-title">
        {title}
      </h2>
      <ul className="needs">
        {rows.map((r) => (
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
    </section>
  )
}

export type WeekDayView = {
  key: string
  /** "Today" or the weekday. */
  weekday: string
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

/** How far each day hangs below the line's ends, in pixels. */
const DIP = [0, 16, 25, 28, 25, 16, 0]

/** Seven days on a curved line: a ball where the player has something on, a dot on a free day. */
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
    <section aria-labelledby="week">
      <h2 id="week" className="section-title">
        {title}
      </h2>
      <div className="week-scroll">
        <div className="week-line">
          <svg viewBox="0 0 700 44" preserveAspectRatio="none" aria-hidden>
            <path d="M8 3Q350 60 692 3" />
          </svg>
          <ul className="week" data-week>
            {days.map((d, i) => {
              const body = (
                <>
                  <span className="sr-only">{d.say}</span>
                  <span className="week-spot" aria-hidden>
                    <i />
                    {d.sport && <SportBall sport={d.sport} size={84} />}
                  </span>
                  <span className="week-name" aria-hidden>
                    {d.weekday}
                  </span>
                  <b aria-hidden>{d.day}</b>
                  <small aria-hidden>{d.line}</small>
                </>
              )
              return (
                <li
                  key={d.key}
                  style={{ '--dip': `${DIP[i]}px` } as CSSProperties}
                  data-day={d.key}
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
        </div>
      </div>
    </section>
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

/** The player: their card in short, their last result and their streak. */
export async function Me({ sport, name, hasCard, line, streak, last }: MeProps) {
  const t = await getTranslations('Home.me')
  return (
    <section aria-label={t('label')} className="me" data-me>
      <Link href="/profile" className="me-card" style={sportStyle(sport)}>
        {sport ? (
          <SportBall sport={sport} size={220} />
        ) : (
          // No sport yet: any of them.
          <span className="me-any" aria-hidden>
            {['football', 'badminton', 'pickleball'].map((id) => (
              <SportBall key={id} sport={id} size={150} />
            ))}
          </span>
        )}
        <b>{name}</b>
        <span>{hasCard ? line : t('noCard')}</span>
        <em>
          {t(hasCard ? 'card' : 'create')}
          <ChevronRight aria-hidden />
        </em>
      </Link>
      {last && (
        <div className="me-last" data-last={last.outcome}>
          <h2>{t(last.outcome)}</h2>
          <p className="me-score" data-score>
            {last.score}
          </p>
          <p>{last.teams}</p>
        </div>
      )}
      {streak && (
        <div className="me-streak" data-streak={streak.count}>
          <h2>{t('streak', { count: streak.count })}</h2>
          <p>{streak.line}</p>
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
    </section>
  )
}
