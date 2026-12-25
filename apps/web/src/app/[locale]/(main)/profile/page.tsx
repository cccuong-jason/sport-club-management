import { Icon } from '@/components/icons/Icon'
import { PLAYER_CARD_TERMS_VERSION, PROVINCE_IDS, PlayerPosition } from '@scm/contract'
import type { CSSProperties, ReactNode } from 'react'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { BigStats } from '@/components/layout/BigStats'
import { AsideLink, PageHeader, Section, labelClass } from '@/components/layout/page'
import { CreateCardForm } from '@/components/profile/CreateCardForm'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { SportHero } from '@/components/sport-art/SportHero'
import { TeamPanel } from '@/components/sport-art/TeamPanel'
import { Link } from '@/i18n/routing'
import { formatDate, givenName, isSport, percent } from '@/lib/format'
import { loadOwnCard } from '@/lib/server/player'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Profile')
  return { title: t('cardTitle') }
}

/** The card's positions are football positions today (ADR 0039): so is its picture. */
const CARD_SPORT = 'football'

/** Badge ids come from config (player-badges.json); unknown ids fall back to the id. */
const badgeKey = (id: string) =>
  `badges.${id}` as `badges.${keyof Messages['PlayerCard']['badges']}`

type Fact = { label: string; value: ReactNode }

function Facts({ label, facts }: { label: string; facts: Fact[] }) {
  return (
    <dl aria-label={label} className="fact-list">
      {facts.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The player profile (ADR 0051, 0059): who they are over the picture, their four numbers, what
 * others say and the sports they play. The owner sees every number here; only established
 * strengths are ever public (ADR 0039).
 */
export default async function ProfilePage() {
  const session = await requireSession()
  const [t, tCard, tProvince, tSports, tShell, locale, card, prefs] = await Promise.all([
    getTranslations('Profile'),
    getTranslations('PlayerCard'),
    getTranslations('SeoPages.provinces'),
    getTranslations('Sports'),
    getTranslations('Shell'),
    getLocale(),
    loadOwnCard(session),
    loadPreferences(session),
  ])

  if (!card) {
    return (
      <div className="space-y-10">
        <PageHeader
          title={t('cardTitle')}
          subtitle={t('noCardSubtitle')}
          aside={<AsideLink href="/profile/figure">{t('figure.change')}</AsideLink>}
        />
        <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] min-[1600px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Section
            id="consent"
            title={tCard('consent.title')}
            className="rounded-card bg-surface p-5 sm:p-7"
          >
            <div className="max-w-prose space-y-3 text-sm leading-relaxed">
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
          <Section id="create-card" title={t('create.title')}>
            <p className="mb-4 max-w-prose text-sm text-muted-foreground">
              {t('create.sportNote')}
            </p>
            <CreateCardForm
              defaultName={session.name}
              termsVersion={PLAYER_CARD_TERMS_VERSION}
              positions={PlayerPosition.options.map((id) => ({
                id,
                label: tCard(`positions.${id}`),
              }))}
              provinces={PROVINCE_IDS.filter((id) => tProvince.has(id))
                .map((id) => ({ id, label: tProvince(id) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
            />
          </Section>
        </div>
      </div>
    )
  }

  const { profile, reputation: r, level } = card
  const showUp = percent(r.showUpRate)
  const clubs = session.memberships.filter((m) => m.status === 'active')
  const given = givenName(profile.displayName)
  const province = profile.homeProvince
  const homeProvince = province && tProvince.has(province) ? tProvince(province) : null
  const sportName = (id: string) => (isSport(id) ? tSports(id) : id)

  return (
    <>
      <SportHero
        sport={CARD_SPORT}
        kick={
          // Its size follows its letters (styles/people.css).
          <span style={{ '--len': Math.max(3, [...given].length) } as CSSProperties}>{given}</span>
        }
        figures={<OwnFigure sport={CARD_SPORT} figure={prefs?.figure} move="play" />}
        className="hero-name"
        aria-labelledby="player"
      >
        <h1 id="player" className="hero-title">
          <span className={given === profile.displayName ? 'sr-only' : 'mb-1 block text-xl'}>
            {profile.displayName}
          </span>{' '}
          {profile.positions.map((p) => tCard(`positions.${p}`)).join(', ')}
        </h1>
        <p className="hero-line">
          {homeProvince && `${homeProvince}. `}
          {profile.visibility === 'public' ? t('visibilityPublic') : t('visibilityPrivate')}
        </p>
        <div className="hero-actions">
          <Link href="/profile/edit" className="btn btn-light">
            <Icon name="edit" className="size-5" />
            {tShell('actions.editProfile')}
          </Link>
          <Link href="/games" className="btn btn-scrim">
            <Icon name="search" className="size-5" />
            {tShell('actions.findGame')}
          </Link>
          <Link href="/profile/figure" className="btn btn-scrim">
            <Icon name="person" className="size-5" />
            {t('figure.change')}
          </Link>
        </div>
      </SportHero>

      <div className="space-y-12 pt-9">
        <BigStats
          sport={CARD_SPORT}
          label={t('reliability')}
          stats={[
            { label: t('big.matches', { count: r.matchesPlayed }), value: r.matchesPlayed },
            ...(showUp === null ? [] : [{ label: t('big.showUp'), value: `${showUp}%` }]),
            { label: t('big.streak', { count: r.showUpStreak }), value: r.showUpStreak },
            { label: t('big.noShows', { count: r.noShows }), value: r.noShows },
          ]}
        />

        <div className="grid grid-cols-1 gap-x-12 gap-y-12 lg:grid-cols-2">
          <Section id="attributes" title={t('attributes')}>
            <ul className="fact-list">
              {card.attributes.map((a) => (
                <li key={a.attribute}>
                  <b className={a.value === null ? 'text-muted-foreground' : 'text-lg'}>
                    {tCard(`attributes.${a.attribute}`)}
                  </b>
                  {a.value === null ? (
                    <span className="text-right text-muted-foreground">{t('moreRatings')}</span>
                  ) : (
                    <span className="text-right">
                      {t('outOfFive', { value: Math.round(a.value * 10) / 10 })}
                      {a.public && (
                        <span className="block text-sm font-medium text-success">
                          {t('publicStrength')}
                        </span>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-3 max-w-prose text-sm text-muted-foreground">{t('attributesNote')}</p>
          </Section>

          <Section id="teams" title={t('teams')}>
            {clubs.length === 0 ? (
              <div className="rounded-panel bg-surface px-5 py-5">
                <p className="mb-4 text-muted-foreground">{t('teamsEmpty')}</p>
                <AsideLink href="/onboarding">{tShell('actions.joinTeam')}</AsideLink>
              </div>
            ) : (
              <ul className="grid gap-[1.125rem] sm:grid-cols-2">
                {clubs.map((m) => (
                  <li key={m.clubId}>
                    <TeamPanel
                      sport={m.sport}
                      sportLabel={tShell(`roles.${m.role}`)}
                      name={sportName(m.sport)}
                      label={`${sportName(m.sport)}, ${m.clubName}`}
                    >
                      <p className="mt-1 break-words font-medium">{m.clubName}</p>
                    </TeamPanel>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            id="reliability"
            title={t('reliability')}
            aside={r.lowSample ? tCard('reputation.lowSample') : null}
          >
            <Facts
              label={t('reliability')}
              facts={[
                { label: t('stats.lateCancels'), value: r.lateCancels },
                { label: t('stats.bestStreak'), value: r.bestShowUpStreak },
                { label: t('stats.punctual'), value: r.punctualStreak },
                { label: t('stats.bestPunctual'), value: r.bestPunctualStreak },
                { label: t('since'), value: formatDate(r.memberSince, locale) },
              ]}
            />
            <p className="mt-3 max-w-prose text-sm text-muted-foreground">{t('reliabilityNote')}</p>
          </Section>

          <div className="space-y-12">
            <Section id="level" title={t('level')}>
              {level ? (
                <>
                  <Facts
                    label={t('level')}
                    facts={[
                      { label: t('level'), value: t('outOfFive', { value: level.band }) },
                      { label: t('stats.ratedMatches'), value: level.ratedMatches },
                      {
                        label: t('stats.levelVisibility'),
                        value: level.public ? t('levelPublic') : tCard('level.private'),
                      },
                    ]}
                  />
                  {level.provisional && (
                    <p className="mt-3 text-sm text-muted-foreground">
                      {tCard('level.provisional')}
                    </p>
                  )}
                </>
              ) : (
                <p className="rounded-panel bg-surface px-5 py-5 text-muted-foreground">
                  {t('levelNone')}
                </p>
              )}
            </Section>

            <Section id="badges" title={t('badges')}>
              {r.badges.length === 0 ? (
                <p className="rounded-panel bg-surface px-5 py-5 text-muted-foreground">
                  {t('badgesEmpty')}
                </p>
              ) : (
                <ul className="fact-list">
                  {r.badges.map((b) => (
                    <li key={b.id}>
                      <b>{tCard.has(badgeKey(b.id)) ? tCard(badgeKey(b.id)) : b.id}</b>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </div>
      </div>
    </>
  )
}
