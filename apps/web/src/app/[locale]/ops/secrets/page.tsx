import { getLocale, getTranslations } from 'next-intl/server'
import { listServiceEnv } from '@scm/core'
import { Empty, PageTitle, StatusBadge, OpsTable } from '@/components/ops/ui'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'

/** Set / not set per secret and service; values are never stored or shown (ADR 0044). */
export default async function OpsSecretsPage() {
  await requireStaff('viewer')
  const [rows, t, locale] = await Promise.all([
    listServiceEnv(await getDb()),
    getTranslations('Ops'),
    getLocale(),
  ])
  return (
    <>
      <PageTitle title={t('secrets.title')} description={t('secrets.description')} />
      {rows.length === 0 ? (
        <Empty>{t('secrets.empty')}</Empty>
      ) : (
        <OpsTable>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.service')}</TableHead>
              <TableHead>{t('columns.name')}</TableHead>
              <TableHead>{t('columns.state')}</TableHead>
              <TableHead>{t('columns.reported')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={`${r.service}|${r.name}`}>
                <TableCell>{r.service}</TableCell>
                <TableCell className="font-mono text-xs">{r.name}</TableCell>
                <TableCell>
                  <StatusBadge
                    status={r.isSet ? 'succeeded' : 'pending'}
                    label={t(r.isSet ? 'secrets.set' : 'secrets.notSet')}
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatDateTime(r.reportedAt, locale)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </OpsTable>
      )}
    </>
  )
}
