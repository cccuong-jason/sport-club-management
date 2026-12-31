import { getLocale, getTranslations } from 'next-intl/server'
import {
  hasRole,
  listOpsAreas,
  listOpsRunRequests,
  listOpsRuns,
  listOpsSources,
  RUN_STATUSES,
} from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { RunRequestForm } from '@/components/ops/RunRequestForm'
import { Empty, NextPage, one, PageTitle, qs, StatusBadge, OpsTable } from '@/components/ops/ui'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Link } from '@/i18n/routing'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'
import { cancelRunAction, cancelRunRequestAction, requestRunAction } from '../actions'

type Search = Promise<Record<string, string | string[] | undefined>>

export default async function OpsRunsPage({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff('viewer')
  const canAct = hasRole(staff.actor.role, 'operator')
  const sp = await searchParams
  const status = RUN_STATUSES.find((s) => s === one(sp.status))
  const source = one(sp.source)
  const cursor = one(sp.cursor)
  const db = await getDb()
  const [runs, requests, areas, sources, t, locale] = await Promise.all([
    listOpsRuns(db, { status, sourceId: source, cursor, limit: 25 }),
    listOpsRunRequests(db, { limit: 10 }),
    listOpsAreas(db),
    listOpsSources(db),
    getTranslations('Ops'),
    getLocale(),
  ])
  const areaLabel = (a: (typeof areas)[number]) =>
    `${locale === 'en' && a.nameEn ? a.nameEn : a.name} (${a.id})`
  return (
    <>
      <PageTitle title={t('runs.title')} description={t('runs.description')} />
      {canAct && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('runs.form.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            {areas.length === 0 ? (
              <Empty>{t('runs.form.noAreas')}</Empty>
            ) : (
              <RunRequestForm
                areas={areas.map((a) => ({ id: a.id, label: areaLabel(a) }))}
                sources={sources.map((s) => ({ id: s.id, label: s.id, enabled: s.enabled }))}
                action={requestRunAction}
              />
            )}
          </CardContent>
        </Card>
      )}

      <section aria-labelledby="ops-requests" className="space-y-3">
        <h2 id="ops-requests" className="text-lg font-semibold">
          {t('runs.requests')}
        </h2>
        {requests.items.length === 0 ? (
          <Empty>{t('runs.noRequests')}</Empty>
        ) : (
          <ul className="divide-y rounded-md border">
            {requests.items.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <StatusBadge status={r.status} label={t(`status.${r.status}`)} />
                <span>{r.areaId}</span>
                <span className="font-mono text-xs">{r.sourceIds.join(', ')}</span>
                <span className="text-muted-foreground">
                  {t(r.dryRun ? 'runs.dry' : 'runs.live')}
                </span>
                {Object.entries(r.results).map(([src, res]) =>
                  'runId' in res ? (
                    <Link
                      key={src}
                      href={`/ops/runs/${res.runId}`}
                      className="font-mono text-xs underline underline-offset-4"
                    >
                      {src}
                    </Link>
                  ) : (
                    <span key={src} className="font-mono text-xs text-destructive">
                      {src}: {res.error}
                    </span>
                  ),
                )}
                <span className="ml-auto text-muted-foreground">
                  {formatDateTime(r.requestedAt, locale)}
                </span>
                {canAct && r.status === 'pending' && !r.claimedAt && (
                  <ActionButton action={cancelRunRequestAction.bind(null, r.id)} variant="ghost">
                    {t('runs.cancelRequest')}
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ops-run-list" className="space-y-3">
        <h2 id="ops-run-list" className="text-lg font-semibold">
          {t('runs.history')}
        </h2>
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor="runs-status" className="text-xs font-medium">
              {t('columns.status')}
            </label>
            <select
              id="runs-status"
              name="status"
              defaultValue={status ?? ''}
              className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">{t('filters.all')}</option>
              {RUN_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="runs-source" className="text-xs font-medium">
              {t('columns.source')}
            </label>
            <select
              id="runs-source"
              name="source"
              defaultValue={source ?? ''}
              className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">{t('filters.all')}</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="secondary" size="sm">
            {t('filters.apply')}
          </Button>
        </form>
        {runs.items.length === 0 ? (
          <Empty>{t('runs.empty')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.started')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
                <TableHead>{t('columns.source')}</TableHead>
                <TableHead>{t('columns.area')}</TableHead>
                <TableHead className="text-right">{t('columns.pages')}</TableHead>
                <TableHead className="text-right">{t('columns.emitted')}</TableHead>
                {canAct && <TableHead>{t('columns.actions')}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">
                    <Link href={`/ops/runs/${r.id}`} className="underline underline-offset-4">
                      {formatDateTime(r.startedAt, locale)}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {t(r.dryRun ? 'runs.dry' : 'runs.live')}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={r.status} label={t(`status.${r.status}`)} />
                    {r.stopReason && (
                      <div className="font-mono text-xs text-muted-foreground">{r.stopReason}</div>
                    )}
                  </TableCell>
                  <TableCell className="font-mono">{r.sourceId ?? r.source}</TableCell>
                  <TableCell>{r.areaId}</TableCell>
                  <TableCell className="text-right">{r.counts.pagesFetched ?? 0}</TableCell>
                  <TableCell className="text-right">{r.counts.emitted ?? 0}</TableCell>
                  {canAct && (
                    <TableCell>
                      {r.status === 'running' && (
                        <ActionButton
                          action={cancelRunAction.bind(null, r.id)}
                          variant="destructive"
                          confirm={t('runs.cancelConfirm')}
                        >
                          {t('runs.cancel')}
                        </ActionButton>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
        <NextPage
          href={
            runs.nextCursor ? `/ops/runs${qs({ status, source, cursor: runs.nextCursor })}` : null
          }
          label={t('next')}
        />
      </section>
    </>
  )
}
