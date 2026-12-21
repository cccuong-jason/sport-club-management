import { PLAYER_CARD_TERMS_VERSION, PROVINCE_IDS, PlayerPosition } from '@scm/contract'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { PlayerTradingCard, LevelChip } from '@/components/cards/TradingCards'
import { PageHeader, Section, Stat, StatGrid, labelClass } from '@/components/layout/page'
import { CreateCardForm } from '@/components/profile/CreateCardForm'
import { formatDate, isSport, percent } from '@/lib/format'
import { playerCardData } from '@/lib/server/card-view'
import { loadOwnCard } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { cn } from '@/lib/utils'

export async function generateMetadata() {
  const t = await getTranslations('Profile')
  return { title: t('cardTitle') }
}

const DASH = '–'

/** Badge ids come from config (player-badges.json); unknown ids fall back to the id. */
const badgeKey = (id: string) =>
  `badges.${id}` as `badges.${keyof Messages['PlayerCard']['badges']}`

/** The player profile (ADR 0051): the player card first, every number beside it. */
export default async function ProfilePage() {
  const session = await requireSession()
  const [t, tCard, tProvince, tSports, tShell, locale, card] = await Promise.all([
    getTranslations('Profile'),
    getTranslations('PlayerCard'),
    getTranslations('SeoPages.provinces'),
    getTranslations('Sports'),
    getTranslations('Shell'),
    getLocale(),
    loadOwnCard(session),
  ])

  if (!card) {
    return (
      <div className="space-y-10">
        <PageHeader title={t('cardTitle')} subtitle={t('noCardSubtitle')} />
        <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] min-[1600px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Section id="consent" title={tCard('consent.title')}>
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

  const data = await playerCardData(card)
  const r = card.reputation
  const showUp = percent(r.showUpRate)
  const clubs = session.memberships.filter((m) => m.status === 'active')

  return (
    <div className="space-y-10">
      <PageHeader
        title={card.profile.displayName}
        subtitle={t('memberSince', { date: formatDate(r.memberSince, locale) })}
      />
      <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)] min-[1600px]:grid-cols-[22rem_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <PlayerTradingCard data={data} label={tCard('title')} />
          <p className="max-w-sm text-sm text-muted-foreground">
            {card.profile.visibility === 'public' ? t('visibilityPublic') : t('visibilityPrivate')}
          </p>
        </div>

        <div className="space-y-10">
          <Section
            id="reliability"
            title={t('reliability')}
            aside={r.lowSample ? tCard('reputation.lowSample') : null}
          >
            <p className="mb-3 max-w-prose text-sm text-muted-foreground">{t('reliabilityNote')}</p>
            <StatGrid label={t('reliability')}>
              <Stat label={t('stats.matches')} value={r.matchesPlayed} />
              <Stat label={t('stats.showUp')} value={showUp === null ? DASH : `${showUp}%`} />
              <Stat label={t('stats.noShows')} value={r.noShows} />
              <Stat label={t('stats.lateCancels')} value={r.lateCancels} />
            </StatGrid>
          </Section>

          <Section id="streaks" title={t('streaks')}>
            <StatGrid label={t('streaks')}>
              <Stat label={t('stats.streak')} value={r.showUpStreak} />
              <Stat label={t('stats.bestStreak')} value={r.bestShowUpStreak} />
              <Stat label={t('stats.punctual')} value={r.punctualStreak} />
              <Stat label={t('stats.bestPunctual')} value={r.bestPunctualStreak} />
            </StatGrid>
          </Section>

          <Section id="level" title={t('level')}>
            {card.level ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <LevelChip
                    band={card.level.band}
                    label={tCard('level.band', { band: card.level.band })}
                  />
                  {card.level.provisional && (
                    <span className="text-sm text-muted-foreground">
                      {tCard('level.provisional')}
                    </span>
                  )}
                </div>
                <StatGrid label={t('level')} className="sm:grid-cols-2">
                  <Stat label={t('stats.ratedMatches')} value={card.level.ratedMatches} />
                  <Stat
                    label={t('stats.levelVisibility')}
                    value={
                      <span className="font-sans text-base font-semibold tracking-normal">
                        {card.level.public ? t('levelPublic') : tCard('level.private')}
                      </span>
                    }
                  />
                </StatGrid>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('levelNone')}</p>
            )}
          </Section>
        </div>

        <div className="space-y-10 lg:col-start-2 min-[1600px]:col-start-auto">
          <Section id="attributes" title={t('attributes')}>
            <p className="mb-3 max-w-prose text-sm text-muted-foreground">{t('attributesNote')}</p>
            <ul className="space-y-1 rounded-2xl bg-surface p-2">
              {card.attributes.map((a) => (
                <li
                  key={a.attribute}
                  className="grid min-h-11 grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] items-center gap-3 px-2 text-sm"
                >
                  <span className="font-semibold">{tCard(`attributes.${a.attribute}`)}</span>
                  {a.value === null ? (
                    <span className="col-span-2 text-muted-foreground">
                      {tCard('strengths.notEnough', { ratings: a.ratings })}
                    </span>
                  ) : (
                    <>
                      <span className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <span
                          className="block h-full rounded-full bg-foreground/70"
                          style={{ width: `${(a.value / 5) * 100}%` }}
                        />
                      </span>
                      <span className="flex items-center gap-2 tabular-nums">
                        <span className="font-semibold">{a.value.toFixed(1)}</span>
                        {a.public && (
                          <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                            {t('publicStrength')}
                          </span>
                        )}
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </Section>

          <Section id="badges" title={t('badges')}>
            {r.badges.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('badgesEmpty')}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {r.badges.map((b) => (
                  <li
                    key={b.id}
                    className="rounded-xl bg-surface px-3 py-1.5 text-sm font-semibold"
                  >
                    {tCard.has(badgeKey(b.id)) ? tCard(badgeKey(b.id)) : b.id}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section id="teams" title={t('teams')}>
            {clubs.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('teamsEmpty')}</p>
            ) : (
              <ul className="space-y-1 rounded-2xl bg-surface p-2">
                {clubs.map((m) => (
                  <li
                    key={m.clubId}
                    className="flex min-h-11 items-center justify-between gap-3 px-2 text-sm"
                  >
                    <span className="min-w-0 truncate font-semibold">{m.clubName}</span>
                    <span className={cn('shrink-0 text-muted-foreground')}>
                      {isSport(m.sport) ? tSports(m.sport) : m.sport} · {tShell(`roles.${m.role}`)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  )
}
