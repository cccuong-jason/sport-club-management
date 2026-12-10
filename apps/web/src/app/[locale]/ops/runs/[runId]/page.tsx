import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { getOpsRun, hasRole, isOpsPortalError, RUN_STEP_COUNTERS } from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { Empty, NextPage, one, PageTitle, qs, StatusBadge, OpsTable } from '@/components/ops/ui'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Link } from '@/i18n/routing'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'
import { cancelRunAction } from '../../actions'

type Props = {
  params: Promise<{ runId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function CountList({
  title,
  counts,
  empty,
}: {
  title: string
  counts: Record<string, number>
  empty: string
}) {
  const entries = Object.entries(counts).filter(([, n]) => n > 0)
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {entries.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {entries
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([k, n]) => (
              <div key={k} className="rounded-md border p-2">
                <dt className="break-all font-mono text-xs text-muted-foreground">{k}</dt>
                <dd className="text-lg font-semibold">{n}</dd>
              </div>
            ))}
        </dl>
      )}
    </section>
  )
}

export default async function OpsRunPage({ params, searchParams }: Props) {
  const staff = await requireStaff('viewer')
  const { runId } = await params
  const cursor = one((await searchParams).cursor)
  let run
  try {
    run = await getOpsRun(await getDb(), runId, { snapshotsCursor: cursor, snapshotsLimit: 50 })
  } catch (e) {
    if (isOpsPortalError(e)) notFound()
    throw e
  }
  const [t, locale] = await Promise.all([getTranslations('Ops'), getLocale()])
  const steps = Object.fromEntries(RUN_STEP_COUNTERS.map((k) => [k, run.counts[k]]))
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle
          title={t('run.title', { source: run.sourceId ?? run.source, area: run.areaId })}
          description={t('run.started', {
            at: formatDateTime(run.startedAt, locale),
            trigger: run.trigger,
          })}
        />
        {hasRole(staff.actor.role, 'operator') && run.status === 'running' && (
          <ActionButton
            action={cancelRunAction.bind(null, run.id)}
            variant="destructive"
            confirm={t('runs.cancelConfirm')}
          >
            {t('runs.cancel')}
          </ActionButton>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">{t('columns.status')}</dt>
          <dd>
            <StatusBadge status={run.status} label={t(`status.${run.status}`)} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('run.mode')}</dt>
          <dd>{t(run.dryRun ? 'runs.dry' : 'runs.live')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('run.stopReason')}</dt>
          <dd className="font-mono text-xs">{run.stopReason ?? run.lastErrorCode ?? '-'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('run.finished')}</dt>
          <dd>{run.finishedAt ? formatDateTime(run.finishedAt, locale) : '-'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('run.jobsPending')}</dt>
          <dd>{run.jobsPending}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('run.budget')}</dt>
          <dd>{t('run.budgetValue', { pages: run.maxPages, tokens: run.maxLlmTokens })}</dd>
        </div>
        {run.requestId && (
          <div>
            <dt className="text-muted-foreground">{t('run.request')}</dt>
            <dd className="break-all font-mono text-xs">{run.requestId}</dd>
          </div>
        )}
      </dl>
      <CountList title={t('run.steps')} counts={steps} empty={t('run.noCounts')} />
      <CountList title={t('run.outcomes')} counts={run.outcomes} empty={t('run.noCounts')} />
      <CountList title={t('run.reasons')} counts={run.reasons} empty={t('run.noCounts')} />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('run.documents')}</h2>
        {run.snapshots.length === 0 ? (
          <Empty>{t('run.noDocuments')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.url')}</TableHead>
                <TableHead>{t('columns.kind')}</TableHead>
                <TableHead className="text-right">{t('columns.http')}</TableHead>
                <TableHead>{t('columns.fetched')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {run.snapshots.map((s) => (
                <TableRow key={s.key}>
                  <TableCell className="max-w-md break-all text-xs">
                    <Link
                      href={`/ops/snapshot${qs({ key: s.key })}`}
                      className="underline underline-offset-4"
                    >
                      {s.url ?? s.sourceRef}
                    </Link>
                  </TableCell>
                  <TableCell className="text-xs">{s.kind}</TableCell>
                  <TableCell className="text-right">{s.httpStatus ?? '-'}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatDateTime(s.fetchedAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
        <NextPage
          href={
            run.snapshotsNextCursor
              ? `/ops/runs/${run.id}${qs({ cursor: run.snapshotsNextCursor })}`
              : null
          }
          label={t('next')}
        />
      </section>
    </>
  )
}
