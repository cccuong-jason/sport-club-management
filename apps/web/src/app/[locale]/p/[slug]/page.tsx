import type { Metadata } from 'next'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { DomainError, getPublicPlayerCard } from '@scm/core'
import { Logo } from '@/components/brand/Logo'
import { CardTexts } from '@/components/card/CardTexts'
import { PlayerCard } from '@/components/card/PlayerCard'
import { ReportPhoto } from '@/components/card/ReportPhoto'
import { groundStyle } from '@/components/profile/ground'
import { MatchCount } from '@/components/profile/MatchCount'
import { PlaceLine } from '@/components/profile/PlaceLine'
import { ProfileTop } from '@/components/profile/ProfileTop'
import Link from 'next/link'
import { intlLocale, percent } from '@/lib/format'
import { cardWords, neutralFigure, photoAddress } from '@/lib/server/card'
import { getDb } from '@/lib/server/db'
import { areaNames } from '@/lib/server/map-area'
import { playerCardRules } from '@/lib/server/player'
import { getSession } from '@/lib/server/session'

type Props = { params: Promise<{ slug: string }> }

/** A private card and one that does not exist answer the same. */
const loadCard = cache(async (slug: string) => {
  try {
    return await getPublicPlayerCard(
      await getDb(),
      slug,
      new Date(),
      undefined,
      await playerCardRules(),
    )
  } catch (e) {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  }
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ slug }, t] = await Promise.all([params, getTranslations('Profile.public')])
  const { displayName } = await loadCard(slug)
  return { title: t('title', { name: displayName }), robots: { index: false, follow: false } }
}

/**
 * Somebody's card as anybody with its link sees it (ADR 0070, 0076): the sport most people chose
 * strengths in, with only what the public card holds. No level is on it, and the figure of a card
 * without a picture is the neutral one: the one they chose is theirs alone (ADR 0065).
 */
export default async function PublicCardPage({ params }: Props) {
  const card = await loadCard((await params).slug)
  const [t, tc, tk, tCard, areas, tBrand, locale] = await Promise.all([
    getTranslations('Profile.public'),
    getTranslations('Profile.card'),
    getTranslations('Card'),
    getTranslations('PlayerCard'),
    areaNames(),
    getTranslations('Brand'),
    getLocale(),
  ])
  const { reputation: r, homeProvince: province, face } = card
  const rate = percent(r.showUpRate)
  const sport = face.strengths[0]?.sport ?? 'football'
  // The positions of the public card are football's.
  const positions = sport === 'football' ? card.positions : []
  const drawn = await cardWords({
    id: 'public',
    name: card.displayName,
    sport,
    position: positions[0] ?? null,
    face,
    photoHref: photoAddress(face, card.slug),
    figure: neutralFigure(sport),
    matches: r.matchesPlayed,
    rate,
  })
  const session = face.photo ? await getSession() : null
  type MedalId = keyof Messages['Profile']['card']['medal']
  return (
    <main id="main" className="page" style={groundStyle(sport)}>
      <ProfileTop sport={sport} title={card.displayName} tabs={false}>
        <PlaceLine
          sport={sport}
          positions={positions.map((id) => ({ id, label: tCard(`positions.${id}`) }))}
          place={province ? areas.province(province) : null}
        />
      </ProfileTop>
      <Link href={`/${locale}`} className="public-brand">
        <Logo name={tBrand('name')} />
      </Link>
      <div className="profile-body card-page">
        <div className="card-page-card">
          <PlayerCard {...drawn} flip={tk('flip')} />
          {session && (
            <CardTexts>
              <ReportPhoto slug={card.slug} label={tk('report.open')} />
            </CardTexts>
          )}
        </div>
        <MatchCount
          count={r.matchesPlayed.toLocaleString(intlLocale(locale))}
          what={t('matches', { count: r.matchesPlayed })}
          medals={r.badges.map(({ id }) => ({
            id,
            label: tc.has(`medal.${id as MedalId}`) ? tc(`medal.${id as MedalId}`) : id,
          }))}
          medalsLabel={tc('medals')}
        >
          {rate === null
            ? tc('attendanceNone')
            : r.showUpStreak > 1
              ? tc('attendanceStreak', { percent: rate, streak: r.showUpStreak })
              : tc('attendance', { percent: rate })}
        </MatchCount>
      </div>
    </main>
  )
}
