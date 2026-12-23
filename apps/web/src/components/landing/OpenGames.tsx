import { MapPin, Plus } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { connection } from 'next/server'
import { hostFact, levelFact, missingFact } from '@/components/match/card-facts'
import { CardRow } from '@/components/match/CardRow'
import { fromGame, placesLeft, type MatchCardData } from '@/components/match/data'
import { MatchCardFace } from '@/components/match/MatchCardFace'
import { Chip } from '@/components/ui/chip'
import { districtNumber, formatDayMonth, formatTime, formatWeekday, isSport } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { signUpHref } from '@/lib/landing'
import { loadLandingGames } from '@/lib/server/landing'

/**
 * The match card for a visitor: the same face and facts as in the app, and a button that leads to
 * sign-up. It imports nothing that brings client code (DESIGN.md, performance budgets), so there
 * is no distance here: that needs the visitor's position.
 */
async function VisitorCard({ d, now }: { d: MatchCardData; now: Date }) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const sport = isSport(d.sport) ? tSports(d.sport) : d.sport
  const format = d.pitchType ? tGames(`pitchTypes.${d.pitchType}`) : t(`formats.${d.format}`)
  const title = d.note ?? t(`titles.${d.format}`, { host: d.hostName })
  const time = formatTime(d.startsAt, locale)
  const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
  const word = dayWord(d.startsAt, now)
  const number = d.venue.district && districtNumber(d.venue.district)
  const district = number ? t('district', { number }) : d.venue.district
  const missing = missingFact(placesLeft(d), t)
  const level = levelFact(d, t)
  const host = hostFact(d.hostReliability, t)
  const asks = d.terms.kind === 'game' && d.terms.joinMode === 'request'
  return (
    <MatchCardFace
      aria-label={t('label', { title, when: `${date} ${time}` })}
      sport={d.sport}
      sportName={sport}
      format={format.toLocaleLowerCase(locale) === sport.toLocaleLowerCase(locale) ? null : format}
      time={time}
      status={
        missing && (
          <Chip icon={missing.icon} tone={missing.tone} small>
            {missing.label}
          </Chip>
        )
      }
      title={title}
      venue={
        <span className="truncate">
          {t('card.dayAt', {
            day: word ? t(`day.${word}`) : date,
            venue: d.venue.name || t('venueTbc'),
          })}
        </span>
      }
      facts={
        <>
          {district && <Chip icon={MapPin}>{district}</Chip>}
          <Chip icon={level.icon}>{level.label}</Chip>
          <Chip icon={host.icon}>
            <span className="sr-only">{t('hostedBy', { host: d.hostName })}: </span>
            {host.label}
          </Chip>
        </>
      }
    >
      <Link href={signUpHref(locale, d.href ?? '/games')} className="btn btn-tone w-full">
        <Plus className="size-5" aria-hidden />
        <span>{t(asks ? 'cta.request' : 'cta.join')}</span>
        <span className="sr-only">
          : {title}, {date} {time}
        </span>
      </Link>
    </MatchCardFace>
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
    <section aria-labelledby="open-games">
      <h2 id="open-games" className="section-title mb-6">
        {title}
      </h2>
      <CardRow label={title}>
        {games.map((g) => (
          <li key={g.id}>
            <VisitorCard d={fromGame(g)} now={now} />
          </li>
        ))}
      </CardRow>
    </section>
  )
}
