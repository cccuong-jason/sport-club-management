import type { ReactNode } from 'react'
import { GameCell, type CellGame, type CellTone } from '@/components/game/GameCell'
import { GameRow } from '@/components/game/GameRow'
import { ClubLink } from '@/components/shell/ClubLink'
import { Link } from '@/i18n/routing'

/*
 * The parts of the player's own page (ADR 0062, 0080), drawn by the server from words the page made.
 * Each is only there when it has something real to say.
 */

/** A row of "Waiting for you": which game, what is asked in a few words, and the one thing to do. */
export type NeedRow = {
  key: string
  kind: string
  sport: string
  sportName: string
  /** Empty for an event without an hour. */
  time: string
  /** "Saturday 02/01". */
  date: string
  place: string
  /** "Held until 20:48", "Game vs FC Thao Dien". */
  note: string
  action: ReactNode
}

/** What waits for the player, soonest first. One alone stands beside the next game on a wide screen. */
export function Needs({
  title,
  waiting,
  rows,
}: {
  title: string
  /** The yellow in words, on every row. */
  waiting: string
  rows: NeedRow[]
}) {
  if (rows.length === 0) return null
  return (
    <section aria-labelledby="needs" className="panel needs">
      <h2 id="needs" className="panel-title">
        {title}
      </h2>
      <ul className="game-list">
        {rows.map((r) => (
          <GameRow
            key={r.key}
            data-need={r.kind}
            sport={r.sport}
            sportName={r.sportName}
            time={r.time}
            date={r.date}
            place={r.place}
            note={r.note}
            waiting={waiting}
            action={r.action}
          />
        ))}
      </ul>
    </section>
  )
}

export type WeekCell = {
  /** The whole cell in words, for screen readers. */
  say: string
  game: CellGame | null
  tone: CellTone
  /** Its own page, the schedule for several games, Games for a free part; null when it is over. */
  href: string | null
  /** The team whose page it is, when it is a team's. */
  clubId: string | null
}
export type WeekDayView = {
  key: string
  today: boolean
  day: number
  /** "Thursday" on a wide screen, "Thu" on a phone. */
  name: string
  short: string
  /** Morning, afternoon, evening. */
  cells: WeekCell[]
}

/** Seven days from today by morning, afternoon and evening: a game is a cell, a free one finds a game. */
export function Week({
  title,
  parts,
  days,
  activeClubId,
}: {
  title: string
  /** The names of the three rows. */
  parts: string[]
  days: WeekDayView[]
  activeClubId: string | null
}) {
  const press = (c: WeekCell) =>
    c.href === null
      ? undefined
      : function pressCell({ className, children }: { className: string; children: ReactNode }) {
          return c.clubId ? (
            <ClubLink
              clubId={c.clubId}
              activeClubId={activeClubId}
              href={c.href!}
              className={className}
            >
              {children}
            </ClubLink>
          ) : (
            // A free part leads to a page of its own: not fetched ahead, there are up to 21.
            <Link href={c.href!} prefetch={c.game ? undefined : false} className={className}>
              {children}
            </Link>
          )
        }
  return (
    <section aria-labelledby="week" className="panel">
      <h2 id="week" className="panel-title">
        {title}
      </h2>
      <div className="week">
        <div className="week-parts" aria-hidden>
          <span />
          {parts.map((p) => (
            <span key={p}>{p}</span>
          ))}
        </div>
        <ul data-week>
          {days.map((d) => (
            <li key={d.key} data-day={d.key} data-today={d.today || undefined}>
              <p className="week-head" aria-hidden>
                <span data-long>{d.name}</span>
                <span data-short>{d.short}</span>
                <b>{d.day}</b>
              </p>
              {d.cells.map((c, i) => (
                <GameCell key={i} say={c.say} game={c.game} tone={c.tone} press={press(c)} />
              ))}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
