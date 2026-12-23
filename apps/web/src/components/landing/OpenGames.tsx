import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { connection } from 'next/server'
import type { GamePublic } from '@scm/contract'
import { durationText, initialOf, levelText } from '@/components/match/card-text'
import { CardRow } from '@/components/match/CardRow'
import { fromGame, placesLeft } from '@/components/match/data'
import { GameAction } from '@/components/match/GameAction'
import { Figure, GameCard } from '@/components/match/GameCard'
import { districtNumber, formatDayMonth, formatTime, formatWeekday, isSport } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { signUpHref } from '@/lib/landing'
import { loadLandingGames } from '@/lib/server/landing'

/**
 * The game card for a visitor: the app's own card and facts, and a button that leads to sign-up.
 * It leaves out what needs client code (DESIGN.md, performance budgets) or an account: the
 * distance (the district stands in) and the level next to the viewer's.
 */
async function VisitorCard({ game, now }: { game: GamePublic; now: Date }) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const d = fromGame(game)
  const title = d.note ?? t(`titles.${d.format}`, { host: d.hostName })
  const time = formatTime(d.startsAt, locale)
  const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
  const word = dayWord(d.startsAt, now)
  const number = d.venue.district && districtNumber(d.venue.district)
  const district = number ? t('district', { number }) : d.venue.district
  const { slotsFilled: taken, capacity, hostReliability: h } = d
  const asks = d.terms.kind === 'game' && d.terms.joinMode === 'request'
  return (
    <GameCard
      aria-label={t('label', { title, when: `${date} ${time}` })}
      sport={d.sport}
      sportName={isSport(d.sport) ? tSports(d.sport) : d.sport}
      day={word ? t(`day.${word}`) : date}
      title={title}
      time={time}
      places={{ taken, capacity, mine: 'next' }}
      placesLabel={
        capacity === null ? t('card.held', { taken }) : t('card.places', { taken, capacity })
      }
      you={t('card.you')}
      host={{
        name: d.hostName,
        initial: initialOf(d.hostName),
        note: t('card.host.role'),
        side:
          h.kind === 'rate' ? (
            <Figure value={`${h.percent}%`} unit={t('card.host.onTime')} />
          ) : (
            <small>{t(h.kind === 'new' ? 'card.host.new' : 'card.host.neverCancelled')}</small>
          ),
      }}
      venue={{
        name: d.venue.name || t('venueTbc'),
        note: t('card.until', { start: time, end: formatTime(d.endsAt, locale) }),
        side: district && <small>{district}</small>,
      }}
      facts={[
        { label: t('card.level.label'), value: levelText(d, t) },
        {
          label: t('card.format'),
          value: d.pitchType ? tGames(`pitchTypes.${d.pitchType}`) : t(`formats.${d.format}`),
        },
        { label: t('card.length'), value: durationText(d.startsAt, d.endsAt, t) },
      ]}
    >
      <Link href={signUpHref(locale, d.href ?? '/games')} className="game-action">
        <GameAction count={{ taken, capacity, unit: t('card.people') }}>
          {asks ? t('cta.request') : t(placesLeft(d) === 1 ? 'card.last' : 'cta.join')}
        </GameAction>
        <span className="sr-only">
          : {title}, {date} {time}
        </span>
      </Link>
    </GameCard>
  )
}

/** Real games with a place left, or nothing at all. */
export async function OpenGames() {
  await connection()
  const now = new Date()
  const [t, games] = await Promise.all([getTranslations('Landing'), loadLandingGames(now)])
  if (games.length === 0) return null
  const tonight = games.every((g) => dayWord(g.startsAt, now) === 'tonight')
  const title = t(tonight ? 'games.tonight' : 'games.soon')
  return (
    <section aria-labelledby="open-games" data-open-games>
      <h2 id="open-games" className="section-title mb-6">
        {title}
      </h2>
      <CardRow label={title}>
        {games.map((g) => (
          <li key={g.id}>
            <VisitorCard game={g} now={now} />
          </li>
        ))}
      </CardRow>
    </section>
  )
}
