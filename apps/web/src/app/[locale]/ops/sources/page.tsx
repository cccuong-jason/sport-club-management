import { getLocale, getTranslations } from 'next-intl/server'
import { hasRole, listOpsSources } from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { Empty, PageTitle, StatusBadge, OpsTable } from '@/components/ops/ui'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { opsConfig, requireStaff } from '@/lib/server/staff'
import { setSourceEnabledAction } from '../actions'

export default async function OpsSourcesPage() {
  const staff = await requireStaff('viewer')
  const canAct = hasRole(staff.actor.role, 'operator')
  const politeness = await (await opsConfig()).get('crawl_politeness')
  const [sources, t, locale] = await Promise.all([
    listOpsSources(await getDb(), politeness),
    getTranslations('Ops'),
    getLocale(),
  ])
  const ms = (v: number) => t('units.ms', { value: v })
  return (
    <>
      <PageTitle title={t('sources.title')} description={t('sources.description')} />
      {sources.length === 0 ? (
        <Empty>{t('sources.empty')}</Empty>
      ) : (
        <OpsTable>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.source')}</TableHead>
              <TableHead>{t('columns.state')}</TableHead>
              <TableHead>{t('columns.rate')}</TableHead>
              <TableHead>{t('columns.recrawl')}</TableHead>
              <TableHead>{t('columns.licence')}</TableHead>
              <TableHead>{t('columns.lastRun')}</TableHead>
              {canAct && <TableHead>{t('columns.actions')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sources.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <div className="font-mono">{s.id}</div>
                  <div className="text-xs text-muted-foreground">
                    {s.adapter}
                    {s.host ? ` · ${s.host}` : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <StatusBadge
                    status={s.enabled ? 'succeeded' : 'stopped'}
                    label={t(s.enabled ? 'sources.enabled' : 'sources.disabled')}
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm">
                  {ms(s.effectiveRateLimitMs)}
                  {s.effectiveRateLimitMs !== s.rateLimitMs && (
                    <div className="text-xs text-muted-foreground">
                      {t('sources.overridden', { value: ms(s.rateLimitMs) })}
                    </div>
                  )}
                  {s.hostIntervalMs !== null && (
                    <div className="text-xs text-muted-foreground">
                      {t('sources.hostInterval', { value: ms(s.hostIntervalMs) })}
                    </div>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm">
                  {t('units.days', { value: s.effectiveRecrawlDays })}
                </TableCell>
                <TableCell className="text-xs">
                  {s.licence ?? t('sources.noLicence')}
                  {s.attribution && <div className="text-muted-foreground">{s.attribution}</div>}
                </TableCell>
                <TableCell className="text-sm">
                  {s.lastRunAt ? (
                    <>
                      {formatDateTime(s.lastRunAt, locale)}
                      {s.lastStatus && (
                        <div className="text-xs text-muted-foreground">
                          {t(`status.${s.lastStatus}` as 'status.running')}
                        </div>
                      )}
                    </>
                  ) : (
                    t('sources.neverRun')
                  )}
                </TableCell>
                {canAct && (
                  <TableCell>
                    <ActionButton
                      action={setSourceEnabledAction.bind(null, s.id, !s.enabled)}
                      aria-label={t(s.enabled ? 'sources.disableNamed' : 'sources.enableNamed', {
                        source: s.id,
                      })}
                    >
                      {t(s.enabled ? 'sources.disable' : 'sources.enable')}
                    </ActionButton>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </OpsTable>
      )}
    </>
  )
}
