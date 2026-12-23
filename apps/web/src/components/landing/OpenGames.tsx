import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { connection } from 'next/server'
import type { GamePublic } from '@scm/contract'
import { fromGame, placesLeft } from '@/components/match/data'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { formatDayMonth, formatTime, formatWeekday, isSport } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { signUpHref } from '@/lib/landing'
import { loadLandingGames } from '@/lib/server/landing'

/**
 * One open game for a visitor, as a plain row that leads to sign-up. The shared match card takes
 * this place once its next version is in; it must bring no client translations here (DESIGN.md,
 * performance budgets).
 */
async function OpenGame({ game, now }: { game: GamePublic; now: Date }) {
  const [t, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const d = fromGame(game)
  const word = dayWord(d.startsAt, now)
  const day = word
    ? t(`day.${word}`)
    : `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
  const left = placesLeft(d)
  return (
    <Link
      href={signUpHref(locale, d.href ?? '/games')}
      style={sportStyle(d.sport)}
      className="open-game"
    >
      <SportBall sport={d.sport} size={84} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          {isSport(d.sport) ? tSports(d.sport) : d.sport}, {day}
        </span>
        <span className="open-game-time">{formatTime(d.startsAt, locale)}</span>
        <span className="block break-words font-semibold">
          {d.note ?? t(`titles.${d.format}`, { host: d.hostName })}
        </span>
        <span className="block">{d.venue.name || t('venueTbc')}</span>
        {left !== null && left > 0 && (
          <span className="block font-semibold">{t('status.placesLeft', { count: left })}</span>
        )}
      </span>
    </Link>
  )
}

/** Real games with a place left, or nothing at all. */
export async function OpenGames() {
  await connection()
  const now = new Date()
  const [t, games] = await Promise.all([getTranslations('Landing'), loadLandingGames(now)])
  if (games.length === 0) return null
  const tonight = games.every((g) => dayWord(g.startsAt, now) === 'tonight')
  return (
    <section aria-labelledby="open-games">
      <h2 id="open-games" className="section-title mb-5">
        {t(tonight ? 'games.tonight' : 'games.soon')}
      </h2>
      <ul className="grid gap-3.5 md:grid-cols-2">
        {games.map((g) => (
          <li key={g.id} data-open-game>
            <OpenGame game={g} now={now} />
          </li>
        ))}
      </ul>
    </section>
  )
}
