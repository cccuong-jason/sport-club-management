import { getLocale, getTranslations } from 'next-intl/server'
import { hasRole, listOpsAreas, listOpsCells } from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { Empty, NextPage, one, PageTitle, qs, StatusBadge, OpsTable } from '@/components/ops/ui'
import { Button } from '@/components/ui/button'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'
import { updateCellAction } from '../actions'

const STATUSES = ['pending', 'running', 'done', 'failed'] as const
type Search = Promise<Record<string, string | string[] | undefined>>

export default async function OpsCellsPage({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff('viewer')
  const canAct = hasRole(staff.actor.role, 'operator')
  const sp = await searchParams
  const status = STATUSES.find((s) => s === one(sp.status))
  const area = one(sp.area) || undefined
  const cursor = one(sp.cursor)
  const db = await getDb()
  const [page, areas, t, locale] = await Promise.all([
    listOpsCells(db, { status, areaId: area, cursor, limit: 50 }),
    listOpsAreas(db),
    getTranslations('Ops'),
    getLocale(),
  ])
  return (
    <>
      <PageTitle title={t('cells.title')} description={t('cells.description')} />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="cells-area" className="text-xs font-medium">
            {t('columns.area')}
          </label>
          <select
            id="cells-area"
            name="area"
            defaultValue={area ?? ''}
            className="flex h-9 max-w-xs rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{t('filters.all')}</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="cells-status" className="text-xs font-medium">
            {t('columns.status')}
          </label>
          <select
            id="cells-status"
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
        <Button type="submit" variant="secondary" size="sm">
          {t('filters.apply')}
        </Button>
      </form>
      {page.items.length === 0 ? (
        <Empty>{t('cells.empty')}</Empty>
      ) : (
        <OpsTable>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.cell')}</TableHead>
              <TableHead>{t('columns.status')}</TableHead>
              <TableHead className="text-right">{t('columns.found')}</TableHead>
              <TableHead className="text-right">{t('columns.attempts')}</TableHead>
              <TableHead>{t('columns.due')}</TableHead>
              {canAct && <TableHead>{t('columns.actions')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((c) => {
              const ref = { areaId: c.areaId, sourceId: c.sourceId, cellKey: c.cellKey }
              return (
                <TableRow key={`${c.areaId}|${c.sourceId}|${c.cellKey}`}>
                  <TableCell className="text-xs">
                    <div className="font-mono">{c.cellKey}</div>
                    <div className="text-muted-foreground">
                      {c.areaId} · {c.sourceId}
                      {c.lastErrorCode ? ` · ${c.lastErrorCode}` : ''}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={c.status} label={t(`status.${c.status}`)} />
                  </TableCell>
                  <TableCell className="text-right">{c.found}</TableCell>
                  <TableCell className="text-right">{c.attempts}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {c.dueAt ? formatDateTime(c.dueAt, locale) : '-'}
                  </TableCell>
                  {canAct && (
                    <TableCell className="space-x-2 whitespace-nowrap">
                      <ActionButton action={updateCellAction.bind(null, ref, 'requeue')}>
                        {t('work.requeue')}
                      </ActionButton>
                      <ActionButton
                        action={updateCellAction.bind(null, ref, 'done')}
                        variant="ghost"
                      >
                        {t('work.done')}
                      </ActionButton>
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </OpsTable>
      )}
      <NextPage
        href={page.nextCursor ? `/ops/cells${qs({ status, area, cursor: page.nextCursor })}` : null}
        label={t('next')}
      />
    </>
  )
}
