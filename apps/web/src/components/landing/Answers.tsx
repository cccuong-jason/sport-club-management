import { GameAction } from '@/components/match/GameAction'
import { CardRow } from '@/components/match/CardRow'
import { GameCard } from '@/components/match/GameCard'
import {
  choicesQuery,
  fitShown,
  hasChoices,
  signUpHref,
  welcomeHref,
  type Found,
  type Judged,
} from '@/lib/finder'
import { fill, joinWords, levelNow, reasonsOf, type GameView, type Said, type Words } from './view'

/*
 * The games that suit, or the nearest ones and what differs (ADR 0063), as the app's own cards. The
 * server draws the first ones; after a choice the finder loads this same code and draws the next.
 */

/** With fewer that suit, near misses stand beside them. */
const FEW = 3

export function Reasons({ said }: { said: Said[] }) {
  if (!said.length) return null
  return (
    <ul className="reasons">
      {said.map(({ ok, text }) => (
        <li key={text} data-off={ok ? undefined : ''}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path
              d={
                ok
                  ? 'M4 12.5L9.5 18L20 6.5'
                  : 'M4 8H20M15.5 3.5L20 8L15.5 12.5M20 16H4M8.5 11.5L4 16L8.5 20.5'
              }
            />
          </svg>
          {text}
        </li>
      ))}
    </ul>
  )
}

function Card({ judged, words }: { judged: Judged<GameView>; words: Words }) {
  const { game: g } = judged
  const { copy, locale, choices } = words
  return (
    <li id={`game-${g.id}`}>
      <GameCard
        aria-label={g.label}
        sport={g.sport}
        sportName={g.sportName}
        day={g.when}
        title={g.title}
        time={g.time}
        venue={{ name: g.venue, note: g.district }}
        level={{ title: copy.levelTitle, ...levelNow(judged, copy) }}
        facts={g.facts}
      >
        <a
          href={signUpHref(locale, `/games/${g.id}${choicesQuery(choices)}`)}
          className="game-action"
        >
          <GameAction
            count={{ taken: g.taken, capacity: g.capacity, mine: 'next', unit: copy.people }}
          >
            {joinWords(g, copy)}
          </GameAction>
          <span className="sr-only">: {g.label}</span>
        </a>
      </GameCard>
      <Reasons said={reasonsOf(judged, words)} />
    </li>
  )
}

export function Answers({
  found: { fit, near },
  partial,
  words,
}: {
  found: Found<GameView>
  /** There are later games we have not read: no totals, and no "none". */
  partial: boolean
  words: Words
}) {
  const { copy, choices, mine, locale } = words
  if (!fit.length && !near.length) return null
  const asked = hasChoices(choices, null) || mine
  const title = !fit.length
    ? partial
      ? copy.nonePartial
      : copy.none
    : !asked
      ? copy.soon
      : partial
        ? copy.fitSome
        : fill(fit.length === 1 ? copy.fitOne : copy.fitMany, { count: fit.length })
  const row = (list: Judged<GameView>[], label: string) => (
    <CardRow label={label}>
      {list.map((j) => (
        <Card key={j.game.id} judged={j} words={words} />
      ))}
    </CardRow>
  )
  return (
    <section aria-labelledby="open-games" data-open-games className="answers">
      <h2 id="open-games">{title}</h2>
      {fit.length > 0 && !asked && <p className="landing-lead">{copy.soonLead}</p>}
      {row(fit.length ? fit.slice(0, fitShown(asked)) : near, title)}
      {fit.length > 0 && fit.length < FEW && near.length > 0 && (
        <>
          <h3>{copy.nearly}</h3>
          {row(near, copy.nearly)}
        </>
      )}
      <p>
        <a href={welcomeHref(locale, choices, 'sign-up', 'games')} className="landing-link">
          {copy.seeAll}
        </a>
      </p>
    </section>
  )
}
