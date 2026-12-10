import { getLocale, getTranslations } from 'next-intl/server'
import { listConfigModules } from '@scm/core'
import { PageTitle, StatusBadge, OpsTable } from '@/components/ops/ui'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Link } from '@/i18n/routing'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'

export default async function OpsConfigPage() {
  await requireStaff('viewer')
  const [modules, t, locale] = await Promise.all([
    listConfigModules(await getDb()),
    getTranslations('Ops'),
    getLocale(),
  ])
  return (
    <>
      <PageTitle title={t('config.title')} description={t('config.description')} />
      <OpsTable>
        <TableHeader>
          <TableRow>
            <TableHead>{t('columns.module')}</TableHead>
            <TableHead className="text-right">{t('columns.version')}</TableHead>
            <TableHead>{t('columns.updated')}</TableHead>
            <TableHead>{t('columns.state')}</TableHead>
            <TableHead>{t('columns.consumers')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {modules.map((m) => (
            <TableRow key={m.id}>
              <TableCell>
                <Link
                  href={`/ops/config/${m.id}`}
                  className="font-mono underline underline-offset-4"
                >
                  {m.id}
                </Link>
                <div className="text-xs text-muted-foreground">
                  {t(`config.modules.${m.id}` as 'config.modules.discovery')}
                </div>
              </TableCell>
              <TableCell className="text-right">
                {m.version === 0 ? t('config.defaults') : m.version}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {m.updatedAt ? formatDateTime(m.updatedAt, locale) : '-'}
              </TableCell>
              <TableCell>
                <StatusBadge
                  status={m.status === 'ok' ? 'succeeded' : 'failed'}
                  label={t(`config.status.${m.status}`)}
                />
              </TableCell>
              <TableCell className="text-xs">
                {m.liveConsumers.length === 0
                  ? t('config.noConsumers')
                  : m.liveConsumers.join(', ')}
                {m.envOverrides.length > 0 && (
                  <div className="text-muted-foreground">
                    {t('config.envWins', { names: m.envOverrides.join(', ') })}
                  </div>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </OpsTable>
    </>
  )
}
