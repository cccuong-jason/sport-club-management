import { getLocale, getTranslations } from 'next-intl/server'
import { hasRole, listOpsFrontier } from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { Empty, NextPage, one, PageTitle, qs, StatusBadge, OpsTable } from '@/components/ops/ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'
import { updateFrontierAction } from '../actions'

const STATUSES = ['queued', 'claimed', 'done', 'failed'] as const
type Search = Promise<Record<string, string | string[] | undefined>>

export default async function OpsFrontierPage({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff('viewer')
  const canAct = hasRole(staff.actor.role, 'operator')
  const sp = await searchParams
  const status = STATUSES.find((s) => s === one(sp.status))
  const host = one(sp.host)?.trim() || undefined
  const cursor = one(sp.cursor)
  const [page, t, locale] = await Promise.all([
    listOpsFrontier(await getDb(), { status, host, cursor, limit: 50 }),
    getTranslations('Ops'),
    getLocale(),
  ])
  return (
    <>
      <PageTitle title={t('frontier.title')} description={t('frontier.description')} />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="frontier-status" className="text-xs font-medium">
            {t('columns.status')}
          </label>
          <select
            id="frontier-status"
            name="status"
            defaultValue={status ?? ''}
            className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{t('filters.all')}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="frontier-host" className="text-xs font-medium">
            {t('columns.host')}
          </label>
          <Input id="frontier-host" name="host" defaultValue={host ?? ''} className="w-56" />
        </div>
        <Button type="submit" variant="secondary" size="sm">
          {t('filters.apply')}
        </Button>
      </form>
      {page.items.length === 0 ? (
        <Empty>{t('frontier.empty')}</Empty>
      ) : (
        <OpsTable>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.url')}</TableHead>
              <TableHead>{t('columns.status')}</TableHead>
              <TableHead className="text-right">{t('columns.priority')}</TableHead>
              <TableHead className="text-right">{t('columns.attempts')}</TableHead>
              <TableHead>{t('columns.due')}</TableHead>
              {canAct && <TableHead>{t('columns.actions')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="max-w-md break-all text-xs">
                  {e.url}
                  <div className="text-muted-foreground">
                    {e.sourceId} · {e.originSourceId}
                    {e.lastErrorCode ? ` · ${e.lastErrorCode}` : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <StatusBadge status={e.status} label={t(`status.${e.status}`)} />
                </TableCell>
                <TableCell className="text-right">{e.priority}</TableCell>
                <TableCell className="text-right">{e.attempts}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {e.dueAt ? formatDateTime(e.dueAt, locale) : '-'}
                </TableCell>
                {canAct && (
                  <TableCell className="space-x-2 whitespace-nowrap">
                    <ActionButton action={updateFrontierAction.bind(null, e.id, 'requeue')}>
                      {t('work.requeue')}
                    </ActionButton>
                    <ActionButton
                      action={updateFrontierAction.bind(null, e.id, 'done')}
                      variant="ghost"
                    >
                      {t('work.done')}
                    </ActionButton>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </OpsTable>
      )}
      <NextPage
        href={
          page.nextCursor ? `/ops/frontier${qs({ status, host, cursor: page.nextCursor })}` : null
        }
        label={t('next')}
      />
    </>
  )
}
