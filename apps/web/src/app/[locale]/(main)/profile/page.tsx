import {
  CARD_SPORTS,
  PLAYER_CARD_TERMS_VERSION,
  PROVINCE_IDS,
  type OwnPlayerCard,
  type PlayerSportView,
} from '@scm/contract'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { Section, labelClass } from '@/components/layout/page'
import { CreateCardForm } from '@/components/profile/CreateCardForm'
import { FlatBall } from '@/components/profile/FlatBall'
import { groundStyle } from '@/components/profile/ground'
import { MatchCount } from '@/components/profile/MatchCount'
import type { Medal } from '@/components/profile/Medals'
import { PlaceLine } from '@/components/profile/PlaceLine'
import { ProfileTop } from '@/components/profile/ProfileTop'
import { SkillsPanel } from '@/components/profile/SkillsPanel'
import { SportSwitch } from '@/components/profile/SportSwitch'
import { Link } from '@/i18n/routing'
import { intlLocale, percent } from '@/lib/format'
import { areaNames } from '@/lib/server/map-area'
import { loadOwnCard } from '@/lib/server/player'
import { loadPlayerSports } from '@/lib/server/player-sports'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { scoredSkills } from '@/lib/skill-shape'
import { addSport, removeSport } from './sport-actions'

export async function generateMetadata() {
  const t = await getTranslations('Profile')
  return { title: t('cardTitle') }
}

type Attribute = keyof Messages['PlayerCard']['attributes']
type Position = keyof Messages['PlayerCard']['positions']
type MedalId = keyof Messages['Profile']['card']['medal']

/** Skills and a level come from football ratings alone (ADR 0039, 0070). */
const RATED_SPORT = 'football'

/**
 * The player's own card (ADR 0070): one sport at a time in that sport's colour. Whatever is not
 * known is said in words; no number is made up, and football's are never shown under another sport.
 */
export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ sport?: string | string[]; add?: string | string[] }>
}) {
  const session = await requireSession()
  const [query, t, tc, tCard, tProvince, tSports, areas, locale, card, prefs, { main, sports }] =
    await Promise.all([
      searchParams,
      getTranslations('Profile'),
      getTranslations('Profile.card'),
      getTranslations('PlayerCard'),
      getTranslations('SeoPages.provinces'),
      getTranslations('Sports'),
      areaNames(),
      getLocale(),
      loadOwnCard(session),
      loadPreferences(session),
      loadPlayerSports(session),
    ])
  const view = sports.find((s) => s.sport === query.sport) ?? sports[0]!
  const { sport } = view
  const missing = CARD_SPORTS.filter((s) => !sports.some((v) => v.sport === s))
  const adding = query.add !== undefined && missing.length > 0
  const province = card?.profile.homeProvince
  const top = (
    <ProfileTop
      sport={sport}
      title={card?.profile.displayName ?? session.name}
      figure={<OwnFigure sport={sport} figure={prefs?.figure} move="play" />}
    >
      <PlaceLine
        sport={sport}
        positions={view.positions.map((id) => ({
          id,
          label: tCard(`positions.${id as Position}`),
        }))}
        place={province ? areas.province(province) : null}
      />
    </ProfileTop>
  )

  if (!card)
    return (
      <>
        {top}
        <div className="profile-body card-body">
          <Section id="consent" title={tCard('consent.title')}>
            <div className="max-w-prose space-y-3 leading-relaxed">
              <p>{tCard('consent.intro')}</p>
              <p className="text-muted-foreground">{tCard('consent.dataCollected')}</p>
              <p className="text-muted-foreground">{tCard('consent.ratings')}</p>
              <p className="text-muted-foreground">{tCard('consent.visibility')}</p>
              <p className="text-muted-foreground">{tCard('consent.rights')}</p>
              <p className="text-muted-foreground">{tCard('consent.legalBasis')}</p>
              <p className={labelClass}>
                {tCard('consent.version', { version: PLAYER_CARD_TERMS_VERSION })}
              </p>
            </div>
          </Section>
          <Section
            id="create-card"
            title={t('create.title')}
            className="self-start rounded-[1.625rem] bg-surface p-5 sm:p-8"
          >
            <p className="mb-5 max-w-prose text-muted-foreground">{t('noCardSubtitle')}</p>
            <CreateCardForm
              defaultName={session.name}
              termsVersion={PLAYER_CARD_TERMS_VERSION}
              provinces={PROVINCE_IDS.filter((id) => tProvince.has(id))
                .map((id) => ({ id, label: tProvince(id) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
            />
          </Section>
        </div>
      </>
    )

  const inClub = session.memberships.some((m) => m.status === 'active' && m.sport === sport)
  const canRemove =
    view.listed && view.matchesPlayed === 0 && view.positions.length === 0 && !inClub
  const { visibility, shareSlug } = card.profile
  return (
    <>
      {top}
      <div style={groundStyle(sport)}>
        <SportSwitch
          label={tc('sports')}
          sports={sports.map((s) => ({ id: s.sport, name: tSports(s.sport) }))}
          current={adding ? null : sport}
          add={missing.length > 0 ? tc('add') : null}
        />
        {adding ? (
          <section aria-labelledby="add-sport" className="pt-9">
            <h2 id="add-sport" className="section-title">
              {tc('add')}
            </h2>
            <p className="mt-1 text-muted-foreground">{tc('addHint')}</p>
            <ul className="sport-choices">
              {missing.map((id) => (
                <li key={id}>
                  <form action={addSport.bind(null, id)}>
                    <button type="submit">
                      <FlatBall sport={id} />
                      {tSports(id)}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
            <Link href="/profile" className="btn btn-secondary mt-7">
              {tc('back')}
            </Link>
          </section>
        ) : (
          <div className="profile-body card-body">
            <Matches card={card} view={view} sports={sports} main={main} />
            <Skills card={card} sport={sport} />
            <div className="card-foot">
              <p>{t(visibility === 'public' ? 'visibilityPublic' : 'visibilityPrivate')}</p>
              {visibility === 'public' && shareSlug && (
                <Link href={`/p/${shareSlug}`} className="btn btn-secondary">
                  {tc('openPublic')}
                </Link>
              )}
              {canRemove && (
                <form action={removeSport.bind(null, sport)}>
                  <button type="submit" className="btn btn-secondary">
                    {tc('remove', { sport: tSports(sport) })}
                  </button>
                </form>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

async function Matches({
  card,
  view,
  sports,
  main,
}: {
  card: OwnPlayerCard
  view: PlayerSportView
  sports: PlayerSportView[]
  main: string
}) {
  const [tc, locale] = await Promise.all([getTranslations('Profile.card'), getLocale()])
  const r = card.reputation
  // The job that counts by sport has not come by yet: the total is known, its parts are not.
  const counting = r.matchesPlayed > 0 && sports.every((s) => s.matchesPlayed === 0)
  const count = counting ? r.matchesPlayed : view.matchesPlayed
  const rate = percent(view.showUpRate)
  const medal = (id: string): Medal => ({
    id,
    label: tc.has(`medal.${id as MedalId}`) ? tc(`medal.${id as MedalId}`) : id,
  })
  // Medals count all matches together too; the main card shows those its own sport has not earned.
  const overall =
    view.sport === main || counting ? r.badges.filter((b) => !view.badges.includes(b.id)) : []
  const words = () => {
    if (counting) return tc('counting')
    if (rate === null) return tc('attendanceNone')
    if (view.matchesPlayed > 0 && view.noShows === 0 && view.lateCancels === 0)
      return tc('attendanceAll', { count: view.matchesPlayed })
    return view.showUpStreak > 1
      ? tc('attendanceStreak', { percent: rate, streak: view.showUpStreak })
      : tc('attendance', { percent: rate })
  }
  return (
    <MatchCount
      count={count.toLocaleString(intlLocale(locale))}
      what={tc('matches', { sport: counting ? 'other' : view.sport, count })}
      medals={[
        ...view.badges.map((id) => ({ ...medal(id), sport: view.sport })),
        ...overall.map((b) => ({ ...medal(b.id), note: tc('medalAll') })),
      ]}
      medalsLabel={tc('medals')}
    >
      {words()}
    </MatchCount>
  )
}

async function Skills({ card, sport }: { card: OwnPlayerCard; sport: string }) {
  const [t, tc, tCard, locale] = await Promise.all([
    getTranslations('Profile'),
    getTranslations('Profile.card'),
    getTranslations('PlayerCard.attributes'),
    getLocale(),
  ])
  const nameOf = (a: string) => tCard(a as Attribute)
  const valueOf = (v: number) =>
    v.toLocaleString(intlLocale(locale), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const say = { nameOf, valueOf, sayValue: (v: number) => tc('score', { value: valueOf(v) }) }
  if (sport !== RATED_SPORT)
    return (
      <div className="card-skills">
        <SkillsPanel sport={sport} title={tc('skills')} lead="" skills={[]} {...say}>
          <p className="skills-rest">{tc(sport === 'futsal' ? 'closedFutsal' : 'closed')}</p>
        </SkillsPanel>
      </div>
    )
  const skills = scoredSkills(card.attributes)
  const without = card.attributes.filter((a) => a.value === null).map((a) => nameOf(a.attribute))
  const { level } = card
  const rest = () => {
    if (skills.length === 0) return tc('noScores')
    if (without.length > 3) return tc('othersMissing')
    const names = new Intl.ListFormat(intlLocale(locale)).format(without)
    return tc('missing', { skills: names })
  }
  return (
    <div className="card-skills">
      <SkillsPanel sport={sport} title={tc('skills')} lead={tc('best')} skills={skills} {...say}>
        {without.length > 0 && <p className="skills-rest">{rest()}</p>}
      </SkillsPanel>
      <div className="quiet-line">
        <FlatBall sport={sport} />
        {level ? (
          <p>
            <b>{tc(level.provisional ? 'levelProvisional' : 'levelIs', { band: level.band })}</b>
            {tc(level.public && card.profile.visibility === 'public' ? 'levelShared' : 'onlyYou')}
          </p>
        ) : (
          <p>{t('levelNone')}</p>
        )}
      </div>
    </div>
  )
}
