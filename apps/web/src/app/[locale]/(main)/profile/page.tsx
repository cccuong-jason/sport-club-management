import { getPlayedWards } from '@scm/core'
import {
  CARD_SPORTS,
  PLAYER_CARD_TERMS_VERSION,
  PROVINCE_IDS,
  type OwnPlayerCard,
  type PlayerSportView,
} from '@scm/contract'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { CardTexts } from '@/components/card/CardTexts'
import { CardFlip, PlayerCard } from '@/components/card/PlayerCard'
import { ShareButton } from '@/components/card/ShareButton'
import { Icon } from '@/components/icons/Icon'
import { Panel, StatRow } from '@/components/layout/parts'
import { CreateCardForm } from '@/components/profile/CreateCardForm'
import { FlatBall } from '@/components/profile/FlatBall'
import { Medals, type Medal } from '@/components/profile/Medals'
import { PageBar } from '@/components/profile/PageBar'
import { SportSwitch } from '@/components/profile/SportSwitch'
import { Link } from '@/i18n/routing'
import { intlLocale, percent } from '@/lib/format'
import { cardWords, loadOwnFace, ownFigure, photoAddress } from '@/lib/server/card'
import { areaNames } from '@/lib/server/map-area'
import { getDb } from '@/lib/server/db'
import { loadOwnCard } from '@/lib/server/player'
import { loadPlayerSports } from '@/lib/server/player-sports'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { addSport, removeSport } from './sport-actions'

export async function generateMetadata() {
  const t = await getTranslations('Profile')
  return { title: t('cardTitle') }
}

type MedalId = keyof Messages['Profile']['card']['medal']

/** A level comes from football results alone (ADR 0039, 0070). */
const LEVEL_SPORT = 'football'

/**
 * The player's own card (ADR 0070, 0076): one sport at a time. Whatever is not known is said in
 * words; no number is made up, and one sport's are never shown under another.
 */
export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ sport?: string | string[]; add?: string | string[] }>
}) {
  const session = await requireSession()
  const [
    query,
    t,
    tc,
    tk,
    tCard,
    tProvince,
    tSports,
    areas,
    locale,
    card,
    face,
    prefs,
    { main, sports },
  ] = await Promise.all([
    searchParams,
    getTranslations('Profile'),
    getTranslations('Profile.card'),
    getTranslations('Card'),
    getTranslations('PlayerCard'),
    getTranslations('SeoPages.provinces'),
    getTranslations('Sports'),
    areaNames(),
    getLocale(),
    loadOwnCard(session),
    loadOwnFace(session),
    loadPreferences(session),
    loadPlayerSports(session),
  ])
  const view = sports.find((s) => s.sport === query.sport) ?? sports[0]!
  const { sport } = view
  const missing = CARD_SPORTS.filter((s) => !sports.some((v) => v.sport === s))
  const adding = query.add !== undefined && missing.length > 0
  const province = card?.profile.homeProvince
  if (!card || !face)
    return (
      <div className="card-page">
        <div className="card-side">
          <section className="card-stage bleed" data-sport={sport}>
            <PageBar title={tk('title')} />
            <OwnFigure sport={sport} figure={prefs?.figure} move="play" />
          </section>
        </div>
        <div className="panels">
          <Panel id="consent" title={tCard('consent.title')}>
            <div className="card-terms">
              <p>{tCard('consent.intro')}</p>
              <p>{tCard('consent.dataCollected')}</p>
              <p>{tCard('consent.ratings')}</p>
              <p>{tCard('consent.visibility')}</p>
              <p>{tCard('consent.rights')}</p>
              <p>{tCard('consent.legalBasis')}</p>
              <p>{tCard('consent.version', { version: PLAYER_CARD_TERMS_VERSION })}</p>
            </div>
          </Panel>
          <Panel id="create-card" title={t('create.title')}>
            <CreateCardForm
              defaultName={session.name}
              termsVersion={PLAYER_CARD_TERMS_VERSION}
              provinces={PROVINCE_IDS.filter((id) => tProvince.has(id))
                .map((id) => ({ id, label: tProvince(id) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
            />
          </Panel>
        </div>
      </div>
    )

  const inClub = session.memberships.some((m) => m.status === 'active' && m.sport === sport)
  const canRemove =
    view.listed && view.matchesPlayed === 0 && view.positions.length === 0 && !inClub
  const { visibility, shareSlug } = card.profile
  const isPublic = visibility === 'public'
  const stage = (inner?: ReactNode) => (
    <section className="card-stage bleed" data-sport={adding ? undefined : sport}>
      <PageBar
        title={tk('title')}
        action={
          <Link href="/profile/card" className="bar-button">
            <Icon name="edit" />
            <span className="sr-only">{tk('edit')}</span>
          </Link>
        }
      />
      <SportSwitch
        label={tc('sports')}
        sports={sports.map((s) => ({ id: s.sport, name: tSports(s.sport) }))}
        current={adding ? null : sport}
        add={missing.length > 0 ? tc('add') : null}
      />
      {inner}
    </section>
  )

  if (adding)
    return (
      <div className="card-page">
        <div className="card-side">{stage()}</div>
        <div className="panels">
          <Panel id="add-sport" title={tc('add')}>
            <p className="panel-text">{tc('addHint')}</p>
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
            <Link href="/profile" className="btn btn-quiet mt-4">
              {tc('back')}
            </Link>
          </Panel>
        </div>
      </div>
    )

  const drawn = await cardWords({
    id: 'own',
    name: card.profile.displayName,
    sport,
    positions: view.positions,
    city: province ? areas.province(province) : null,
    face,
    photoHref: photoAddress(face),
    figure: ownFigure(sport, prefs?.figure),
    matches: view.matchesPlayed,
    what: tc('matches', { sport, count: view.matchesPlayed }),
    rate: percent(view.showUpRate),
    since: card.reputation.memberSince,
    others: sports.map((s) => ({ sport: s.sport, matches: s.matchesPlayed })),
    own: true,
  })
  return (
    <div className="card-page">
      <div className="card-side">
        {stage(<PlayerCard {...drawn} back />)}
        <Panel className="card-actions">
          <CardTexts>
            <ShareButton card={drawn.card}>
              <Icon name="share" className="size-5" />
              {tk('share.open')}
            </ShareButton>
          </CardTexts>
          <CardFlip label={tk('flip')} />
        </Panel>
      </div>
      <div className="panels">
        <Numbers userId={session.userId} card={card} view={view} sports={sports} main={main}>
          {canRemove && (
            <form action={removeSport.bind(null, sport)}>
              <button type="submit" className="btn btn-quiet btn-small mt-3">
                {tc('remove', { sport: tSports(sport) })}
              </button>
            </form>
          )}
        </Numbers>
        {sport === LEVEL_SPORT && <Level card={card} />}
        <Panel id="who-sees" title={tc('whoSees')}>
          <p className="panel-text">{t(isPublic ? 'visibilityPublic' : 'visibilityPrivate')}</p>
          {isPublic && shareSlug && (
            <Link href={`/p/${shareSlug}`} className="btn btn-secondary btn-small mt-3">
              {tc('openPublic')}
            </Link>
          )}
        </Panel>
      </div>
    </div>
  )
}

/** Wards are a help, not the page: without them the other numbers still show. */
async function countWards(userId: string): Promise<number> {
  try {
    return (await getPlayedWards(await getDb(), { userId })).wards.length
  } catch {
    return 0
  }
}

/** What is known of this sport, in big numbers, and the medals. */
async function Numbers({
  userId,
  card,
  view,
  sports,
  main,
  children,
}: {
  userId: string
  card: OwnPlayerCard
  view: PlayerSportView
  sports: PlayerSportView[]
  main: string
  /** Under the numbers. */
  children?: ReactNode
}) {
  const r = card.reputation
  const [tc, locale, wards] = await Promise.all([
    getTranslations('Profile.card'),
    getLocale(),
    r.matchesPlayed > 0 ? countWards(userId) : 0,
  ])
  // The job that counts by sport has not come by yet: the total is known, its parts are not.
  const counting = r.matchesPlayed > 0 && sports.every((s) => s.matchesPlayed === 0)
  const count = counting ? r.matchesPlayed : view.matchesPlayed
  const rate = percent(view.showUpRate)
  const number = (n: number) => n.toLocaleString(intlLocale(locale))
  // Wards are counted over all sports together, and say so where there are others.
  const allSports = sports.filter((s) => s.matchesPlayed > 0).some((s) => s !== view)
  const medal = (id: string): Medal => ({
    id,
    label: tc.has(`medal.${id as MedalId}`) ? tc(`medal.${id as MedalId}`) : id,
  })
  // Medals count all matches together too; the main card shows those its own sport has not earned.
  const overall =
    view.sport === main || counting ? r.badges.filter((b) => !view.badges.includes(b.id)) : []
  const medals = [
    ...view.badges.map((id) => ({ ...medal(id), sport: view.sport })),
    ...overall.map((b) => ({ ...medal(b.id), note: tc('medalAll') })),
  ]
  const note = counting
    ? tc('counting')
    : rate === null
      ? tc('attendanceNone')
      : view.showUpStreak > 1
        ? tc('streak', { streak: view.showUpStreak })
        : null
  return (
    <>
      <Panel>
        <StatRow
          label={tc('numbers')}
          stats={[
            {
              label: tc('matches', { sport: counting ? 'other' : view.sport, count }),
              value: number(count),
            },
            ...(wards > 0
              ? [
                  {
                    label: tc(allSports ? 'wardsAll' : 'wards', { count: wards }),
                    value: number(wards),
                  },
                ]
              : []),
            ...(rate === null ? [] : [{ label: tc('present'), value: `${rate}%` }]),
          ]}
        />
        {note && <p className="panel-text stat-note">{note}</p>}
        {children}
      </Panel>
      {medals.length > 0 && (
        <Panel id="medals" title={tc('medals')}>
          <Medals medals={medals} label={tc('medals')} />
        </Panel>
      )}
    </>
  )
}

async function Level({ card }: { card: OwnPlayerCard }) {
  const [t, tc] = await Promise.all([getTranslations('Profile'), getTranslations('Profile.card')])
  const { level } = card
  return (
    <Panel
      id="level"
      title={
        level
          ? tc(level.provisional ? 'levelProvisional' : 'levelIs', { band: level.band })
          : tc('level')
      }
    >
      <p className="panel-text">
        {level
          ? tc(level.public && card.profile.visibility === 'public' ? 'levelShared' : 'onlyYou')
          : t('levelNone')}
      </p>
    </Panel>
  )
}
