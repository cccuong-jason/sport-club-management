import { getLocale, getTranslations } from 'next-intl/server'
import {
  hasRole,
  listAppliedPriors,
  listPriorProposals,
  listSourceAccuracy,
  type AccuracyPoint,
} from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { Empty, NextPage, one, OpsTable, PageTitle, qs } from '@/components/ops/ui'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Link } from '@/i18n/routing'
import { formatDate, formatDateTime, intlLocale } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'
import { decidePriorProposalAction } from '../actions'

type Search = Promise<Record<string, string | string[] | undefined>>

/** The latest week per subject and field, with the week before it for the trend. */
function latestPerSeries(points: readonly AccuracyPoint[]) {
  const series = new Map<string, AccuracyPoint[]>()
  for (const p of points) {
    const key = `${p.subject}\u0000${p.field}`
    series.set(key, [...(series.get(key) ?? []), p])
  }
  return [...series.values()].map((s) => {
    const sorted = [...s].sort((a, b) => a.periodStart.localeCompare(b.periodStart))
    return { latest: sorted[sorted.length - 1]!, previous: sorted[sorted.length - 2] ?? null }
  })
}

/**
 * Source accuracy (ADR 0045): precision per source and field from the weekly leave-one-out
 * job, the prior changes it proposes (applied only when an operator approves), and the priors
 * in force.
 */
export default async function OpsAccuracyPage({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff('viewer')
  const canAct = hasRole(staff.actor.role, 'operator')
  const sp = await searchParams
  const level = one(sp.level) === 'family' ? 'family' : 'kind'
  const db = await getDb()
  const [points, proposals, applied, t, locale] = await Promise.all([
    listSourceAccuracy(db, { level, limit: 2000 }),
    listPriorProposals(db, { status: 'pending', limit: 20, before: one(sp.proposals) }),
    listAppliedPriors(db),
    getTranslations('Ops'),
    getLocale(),
  ])
  const rows = latestPerSeries(points).sort(
    (a, b) =>
      a.latest.subject.localeCompare(b.latest.subject) ||
      a.latest.field.localeCompare(b.latest.field),
  )
  const pct = new Intl.NumberFormat(intlLocale(locale), {
    style: 'percent',
    maximumFractionDigits: 1,
  })
  const num = new Intl.NumberFormat(intlLocale(locale))
  const points2 = new Intl.NumberFormat(intlLocale(locale), {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  })
  const signed = new Intl.NumberFormat(intlLocale(locale), {
    style: 'percent',
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  })

  return (
    <>
      <PageTitle title={t('accuracy.title')} description={t('accuracy.description')} />

      <section aria-labelledby="ops-precision" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="ops-precision" className="text-lg font-semibold">
            {t('accuracy.precision')}
          </h2>
          <nav aria-label={t('accuracy.levelLabel')} className="flex gap-3 text-sm">
            {(['kind', 'family'] as const).map((l) => (
              <Link
                key={l}
                href={`/ops/accuracy${qs({ level: l === 'kind' ? undefined : l })}`}
                aria-current={l === level ? 'page' : undefined}
                className={
                  l === level
                    ? 'font-medium underline underline-offset-4'
                    : 'text-muted-foreground underline-offset-4 hover:underline'
                }
              >
                {t(`accuracy.levels.${l}`)}
              </Link>
            ))}
          </nav>
        </div>
        <p className="text-sm text-muted-foreground">{t('accuracy.precisionHelp')}</p>
        {rows.length === 0 ? (
          <Empty>{t('accuracy.noData')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.source')}</TableHead>
                <TableHead>{t('columns.field')}</TableHead>
                <TableHead className="text-right">{t('columns.precision')}</TableHead>
                <TableHead className="text-right">{t('columns.change')}</TableHead>
                <TableHead className="text-right">{t('columns.agree')}</TableHead>
                <TableHead className="text-right">{t('columns.disagree')}</TableHead>
                <TableHead>{t('columns.week')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ latest: p, previous }) => (
                <TableRow key={`${p.subject}:${p.field}`}>
                  <TableCell className="font-mono">{p.subject}</TableCell>
                  <TableCell className="font-mono">{p.field}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.precision === null ? '-' : pct.format(p.precision)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.precision !== null && previous?.precision != null
                      ? signed.format(p.precision - previous.precision)
                      : '-'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num.format(p.agree)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {num.format(p.disagree)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatDate(p.periodStart, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
      </section>

      <section aria-labelledby="ops-proposals" className="space-y-3">
        <h2 id="ops-proposals" className="text-lg font-semibold">
          {t('accuracy.proposals')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('accuracy.proposalsHelp')}</p>
        {proposals.items.length === 0 ? (
          <Empty>{t('accuracy.noProposals')}</Empty>
        ) : (
          <ul className="space-y-3">
            {proposals.items.map((p) => (
              <li key={p.id} className="space-y-2 rounded-md border p-3 text-sm">
                <p className="font-medium">
                  <span className="font-mono">{p.sourceKind}</span> ·{' '}
                  <span className="font-mono">{p.field}</span>:{' '}
                  {t('accuracy.change', {
                    from: points2.format(p.currentPrior),
                    to: points2.format(p.proposedPrior),
                  })}
                </p>
                <p className="text-muted-foreground">
                  {t('accuracy.evidence', {
                    precision: pct.format(p.precision),
                    samples: num.format(p.samples),
                    week: formatDate(p.periodStart, locale),
                  })}
                </p>
                {canAct && (
                  <div className="flex flex-wrap gap-2">
                    <ActionButton
                      action={decidePriorProposalAction.bind(null, p.id, 'approved')}
                      confirm={t('accuracy.approveConfirm')}
                    >
                      {t('accuracy.approve')}
                    </ActionButton>
                    <ActionButton
                      action={decidePriorProposalAction.bind(null, p.id, 'rejected')}
                      variant="ghost"
                    >
                      {t('accuracy.reject')}
                    </ActionButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <NextPage
          href={
            proposals.nextCursor
              ? `/ops/accuracy${qs({ level: level === 'kind' ? undefined : level, proposals: proposals.nextCursor })}`
              : null
          }
          label={t('next')}
        />
      </section>

      <section aria-labelledby="ops-applied" className="space-y-3">
        <h2 id="ops-applied" className="text-lg font-semibold">
          {t('accuracy.applied')}
        </h2>
        {applied.length === 0 ? (
          <Empty>{t('accuracy.noApplied')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.source')}</TableHead>
                <TableHead>{t('columns.field')}</TableHead>
                <TableHead className="text-right">{t('columns.prior')}</TableHead>
                <TableHead>{t('columns.applied')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {applied.map((a) => (
                <TableRow key={`${a.sourceKind}:${a.field}`}>
                  <TableCell className="font-mono">{a.sourceKind}</TableCell>
                  <TableCell className="font-mono">{a.field}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {points2.format(a.prior)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatDateTime(a.appliedAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
      </section>
    </>
  )
}
