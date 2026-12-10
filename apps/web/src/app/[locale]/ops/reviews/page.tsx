import { getLocale, getTranslations } from 'next-intl/server'
import { hasRole, listFlaggedClosures, listVenueMatches } from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { Empty, NextPage, one, PageTitle, qs } from '@/components/ops/ui'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff, venueActorOf } from '@/lib/server/staff'
import { decideMatchAction } from '../actions'

type Search = Promise<Record<string, string | string[] | undefined>>

/** Review queues: venue matches (ADR 0037) and venues flagged as possibly closed (ADR 0040). */
export default async function OpsReviewsPage({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff('viewer')
  const canAct = hasRole(staff.actor.role, 'operator')
  const sp = await searchParams
  const db = await getDb()
  const actor = venueActorOf(staff)
  const [matches, closures, t, tName, locale] = await Promise.all([
    listVenueMatches(db, actor, {
      status: 'open',
      band: 'review',
      limit: 20,
      cursor: one(sp.matches),
    }),
    listFlaggedClosures(db, actor, { cursor: one(sp.closures), limit: 20 }),
    getTranslations('Ops'),
    getTranslations('VenueName.generated'),
    getLocale(),
  ])
  const pct = new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'vi-VN', {
    style: 'percent',
    maximumFractionDigits: 0,
  })
  return (
    <>
      <PageTitle title={t('reviews.title')} description={t('reviews.description')} />
      <section aria-labelledby="ops-matches" className="space-y-3">
        <h2 id="ops-matches" className="text-lg font-semibold">
          {t('reviews.matches')}
        </h2>
        {matches.items.length === 0 ? (
          <Empty>{t('reviews.noMatches')}</Empty>
        ) : (
          <ul className="space-y-3">
            {matches.items.map((m) => (
              <li key={m.id} className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium">
                    {m.venueA.name || m.venueA.slug}{' '}
                    <span className="text-muted-foreground">/</span>{' '}
                    {m.venueB.name || m.venueB.slug}
                  </p>
                  <span className="text-sm text-muted-foreground">
                    {t('reviews.probability', { value: pct.format(m.probability) })}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t('reviews.features', {
                    distance:
                      m.features.distanceM === null ? '-' : Math.round(m.features.distanceM),
                    similarity: pct.format(m.features.nameSimilarity),
                  })}
                  {m.vetoes.length > 0 && ` · ${m.vetoes.join(', ')}`}
                </p>
                {canAct && (
                  <div className="flex flex-wrap gap-2">
                    <ActionButton
                      action={decideMatchAction.bind(null, m.id, 'merge')}
                      confirm={t('reviews.mergeConfirm')}
                    >
                      {t('reviews.merge')}
                    </ActionButton>
                    <ActionButton
                      action={decideMatchAction.bind(null, m.id, 'keep_separate')}
                      variant="ghost"
                    >
                      {t('reviews.keepSeparate')}
                    </ActionButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <NextPage
          href={matches.nextCursor ? `/ops/reviews${qs({ matches: matches.nextCursor })}` : null}
          label={t('next')}
        />
      </section>

      <section aria-labelledby="ops-closures" className="space-y-3">
        <h2 id="ops-closures" className="text-lg font-semibold">
          {t('reviews.closures')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('reviews.closuresHelp')}</p>
        {closures.items.length === 0 ? (
          <Empty>{t('reviews.noClosures')}</Empty>
        ) : (
          <ul className="divide-y rounded-md border">
            {closures.items.map((v) => (
              <li key={v.venueId} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <span className="font-medium">
                  {v.displayName ||
                    (v.nameLabel ? tName(v.nameLabel.key, v.nameLabel.params) : v.slug)}
                </span>
                <span className="font-mono text-xs text-muted-foreground">{v.slug}</span>
                <span className="ml-auto text-muted-foreground">
                  {t('reviews.flaggedSince', { at: formatDateTime(v.since, locale) })}
                </span>
              </li>
            ))}
          </ul>
        )}
        <NextPage
          href={closures.nextCursor ? `/ops/reviews${qs({ closures: closures.nextCursor })}` : null}
          label={t('next')}
        />
      </section>
    </>
  )
}
