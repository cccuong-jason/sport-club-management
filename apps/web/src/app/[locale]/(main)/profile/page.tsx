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
import { WhoSees } from '@/components/card/WhoSees'
import { Icon } from '@/components/icons/Icon'
import { EmptyState } from '@/components/layout/EmptyState'
import { GroundHead, Panel } from '@/components/layout/parts'
import { levelName } from '@/components/match/card-text'
import { isBand, LevelPicture } from '@/components/play/LevelPicture'
import { CreateCardForm } from '@/components/profile/CreateCardForm'
import { FlatBall } from '@/components/profile/FlatBall'
import { Medals, type Medal } from '@/components/profile/Medals'
import { PageBar } from '@/components/profile/PageBar'
import { SportSwitch } from '@/components/profile/SportSwitch'
import { Link } from '@/i18n/routing'
import { percent } from '@/lib/format'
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
  /** `create`: the notice and the form of a first card. */
  searchParams: Promise<Partial<Record<'sport' | 'add' | 'create', string | string[]>>>
}) {
  const session = await requireSession()
  const [
    query,
    t,
    tc,
    tk,
    tl,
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
    getTranslations('Lead.card'),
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
  if ((!card || !face) && query.create === undefined) {
    const tEmpty = await getTranslations('States.empty')
    return (
      <div className="panels">
        <GroundHead title={tk('title')} />
        {/* What they agree to is read on the next step, before anything is made (ADR 0039). */}
        <EmptyState state="card" title={tEmpty('card')}>
          <Link href="/profile?create=1" className="state-btn">
            {tEmpty('createCard')}
          </Link>
        </EmptyState>
      </div>
    )
  }
  if (!card || !face)
    return (
      <div className="card-page">
        <div className="card-side">
          <section className="card-stage bleed" data-sport={sport}>
            <PageBar title={tk('title')} lead={tl('none')} />
            <OwnFigure sport={sport} figure={prefs?.figure} move="play" />
          </section>
        </div>
        <div className="panels">
          <Panel id="consent" title={tCard('consent.title')}>
            <ul className="points">
              <li>{tCard('consent.short.data')}</li>
              <li>{tCard('consent.short.private')}</li>
              <li>{tCard('consent.short.rights')}</li>
            </ul>
            {/* The whole notice, word for word as it was: what they agree to (ADR 0039). */}
            <details className="card-terms">
              <summary className="btn btn-quiet btn-small">{tCard('consent.whole')}</summary>
              <p>{tCard('consent.intro')}</p>
              <p>{tCard('consent.dataCollected')}</p>
              <p>{tCard('consent.ratings')}</p>
              <p>{tCard('consent.visibility')}</p>
              <p>{tCard('consent.rights')}</p>
              <p>{tCard('consent.legalBasis')}</p>
              <p>{tCard('consent.version', { version: PLAYER_CARD_TERMS_VERSION })}</p>
            </details>
          </Panel>
          <Panel id="create-card" title={t('create.title')} text={tl('create')}>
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
        lead={adding ? undefined : tl('lead')}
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
          <Panel id="add-sport" title={tc('add')} text={tl('addSport')}>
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
        <Panel
          id="score"
          title={tk('scoreTitle')}
          text={tl(drawn.card.score === null ? 'new' : 'score')}
        />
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
        <Panel id="who-sees" title={tc('whoSees')} text={tl(isPublic ? 'public' : 'private')}>
          <CardTexts>
            <WhoSees isPublic={isPublic} known={shareSlug !== null} data={inData(card)} />
          </CardTexts>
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

/** What the data of a public card holds and no page shows (`getPublicPlayerCard`). */
function inData({ level, profile }: OwnPlayerCard) {
  const foot = profile.preferredFoot !== null
  if (level?.public) return foot ? 'both' : 'level'
  return foot ? 'foot' : null
}

/** Wards are a help, not the page: without them the other numbers still show. */
async function countWards(userId: string): Promise<number> {
  try {
    return (await getPlayedWards(await getDb(), { userId })).wards.length
  } catch {
    return 0
  }
}

/** What is known of this sport, as sentences with the numbers in them, and the medals. */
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
  /** Under the sentences. */
  children?: ReactNode
}) {
  const r = card.reputation
  const [tc, tl, wards] = await Promise.all([
    getTranslations('Profile.card'),
    getTranslations('Lead.card'),
    r.matchesPlayed > 0 ? countWards(userId) : 0,
  ])
  // The job that counts by sport has not come by yet: the total is known, its parts are not.
  const counting = r.matchesPlayed > 0 && sports.every((s) => s.matchesPlayed === 0)
  const count = counting ? r.matchesPlayed : view.matchesPlayed
  const rate = percent(view.showUpRate)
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
  const b = (chunks: ReactNode) => <b>{chunks}</b>
  return (
    <>
      <Panel id="played" title={tc('matches', { sport: counting ? 'other' : view.sport, count })}>
        <p className="panel-say told">
          {count === 0
            ? tl('noMatches')
            : rate === null
              ? tl.rich('played', { games: count, b })
              : tl.rich('numbers', { games: count, rate: `${rate}%`, b })}
        </p>
        {counting && <p className="panel-say told">{tl('counting')}</p>}
        {/* At a full rate the streak would say the same once more. */}
        {!counting && rate !== null && rate < 100 && view.showUpStreak > 1 && (
          <p className="panel-say told">{tl('streak', { streak: view.showUpStreak })}</p>
        )}
        {wards > 0 && (
          <p className="panel-say told">
            {tl.rich(allSports ? 'wardsAll' : 'wards', { wards, b })}
          </p>
        )}
        {children}
      </Panel>
      {medals.length > 0 && (
        <Panel id="medals" title={tc('medals')} text={tl('medals')}>
          <Medals medals={medals} label={tc('medals')} />
        </Panel>
      )}
    </>
  )
}

async function Level({ card }: { card: OwnPlayerCard }) {
  const [tl, tc, tMatch] = await Promise.all([
    getTranslations('Lead.card'),
    getTranslations('Profile.card'),
    getTranslations('Match'),
  ])
  const { level } = card
  return (
    <Panel
      id="level"
      className="level-panel"
      title={
        level
          ? tc(level.provisional ? 'levelProvisional' : 'levelIs', {
              band: levelName(level.band, tMatch),
            })
          : tc('level')
      }
      aside={level && isBand(level.band) && <LevelPicture sport={LEVEL_SPORT} band={level.band} />}
      text={
        !level
          ? tl('levelNone')
          : tl(level.public && card.profile.visibility === 'public' ? 'levelShared' : 'level')
      }
    />
  )
}
