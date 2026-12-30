import type { Metadata } from 'next'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { DomainError, getPublicPlayerCard } from '@scm/core'
import { Logo } from '@/components/brand/Logo'
import { Player } from '@/components/brand/Player'
import { groundStyle } from '@/components/profile/ground'
import { MatchCount } from '@/components/profile/MatchCount'
import { PlaceLine } from '@/components/profile/PlaceLine'
import { ProfileTop } from '@/components/profile/ProfileTop'
import { SkillsPanel } from '@/components/profile/SkillsPanel'
import Link from 'next/link'
import { intlLocale, percent } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { playerCardRules } from '@/lib/server/player'
import { scoredSkills } from '@/lib/skill-shape'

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

/** What the public card counts are football's ratings and every sport's matches (ADR 0039). */
const SPORT = 'football'

/**
 * Somebody's card as anybody with its link sees it (ADR 0070): the look of their own, with only
 * what the public card holds. Nothing here says what they have not been rated for, no level, and
 * the figure is the neutral one: the one they chose is theirs alone (ADR 0065).
 */
export default async function PublicCardPage({ params }: Props) {
  const card = await loadCard((await params).slug)
  const [t, tc, tCard, tProvince, tBrand, locale] = await Promise.all([
    getTranslations('Profile.public'),
    getTranslations('Profile.card'),
    getTranslations('PlayerCard'),
    getTranslations('SeoPages.provinces'),
    getTranslations('Brand'),
    getLocale(),
  ])
  const { reputation: r, homeProvince: province } = card
  const rate = percent(r.showUpRate)
  const skills = scoredSkills(card.strengths)
  const valueOf = (v: number) =>
    v.toLocaleString(intlLocale(locale), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  type MedalId = keyof Messages['Profile']['card']['medal']
  return (
    <main id="main" className="page" style={groundStyle(SPORT)}>
      <ProfileTop
        sport={SPORT}
        title={card.displayName}
        tabs={false}
        figure={<Player sport={SPORT} worn />}
      >
        <PlaceLine
          sport={SPORT}
          positions={card.positions.map((id) => ({ id, label: tCard(`positions.${id}`) }))}
          place={province && tProvince.has(province) ? tProvince(province) : null}
        />
      </ProfileTop>
      <Link href={`/${locale}`} className="public-brand">
        <Logo name={tBrand('name')} />
      </Link>
      <div className="profile-body card-body">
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
        <div className="card-skills">
          <SkillsPanel
            sport={SPORT}
            title={tc('skills')}
            lead={t('strength')}
            skills={skills}
            nameOf={(a) => tCard(`attributes.${a as keyof Messages['PlayerCard']['attributes']}`)}
            valueOf={valueOf}
            sayValue={(v) => tc('score', { value: valueOf(v) })}
          >
            {skills.length === 0 && <p className="skills-rest">{t('noStrengths')}</p>}
          </SkillsPanel>
        </div>
      </div>
    </main>
  )
}
