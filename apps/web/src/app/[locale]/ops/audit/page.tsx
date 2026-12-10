import { getLocale, getTranslations } from 'next-intl/server'
import { listAuditLog } from '@scm/core'
import { Empty, NextPage, one, PageTitle, qs } from '@/components/ops/ui'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'

type Search = Promise<Record<string, string | string[] | undefined>>
const show = (v: unknown) => (v === null || v === undefined ? '-' : JSON.stringify(v))

export default async function OpsAuditPage({ searchParams }: { searchParams: Search }) {
  await requireStaff('viewer')
  const sp = await searchParams
  const targetType = one(sp.targetType)
  const targetId = one(sp.targetId)
  const [page, t, locale] = await Promise.all([
    listAuditLog(await getDb(), { cursor: one(sp.cursor), limit: 50, targetType, targetId }),
    getTranslations('Ops'),
    getLocale(),
  ])
  return (
    <>
      <PageTitle title={t('audit.title')} description={t('audit.description')} />
      {page.items.length === 0 ? (
        <Empty>{t('audit.empty')}</Empty>
      ) : (
        <ol className="divide-y rounded-md border">
          {page.items.map((a) => (
            <li key={a.id} className="space-y-1 p-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-mono text-xs">{a.action}</span>
                <span>{a.actorName ?? a.actor}</span>
                <span className="break-all font-mono text-xs text-muted-foreground">
                  {a.targetType}:{a.targetId}
                </span>
                <span className="ml-auto text-muted-foreground">
                  {formatDateTime(a.at, locale)}
                </span>
              </div>
              <p className="break-all font-mono text-xs text-muted-foreground">
                {show(a.before)} {'->'} {show(a.after)}
              </p>
            </li>
          ))}
        </ol>
      )}
      <NextPage
        href={
          page.nextCursor
            ? `/ops/audit${qs({ targetType, targetId, cursor: page.nextCursor })}`
            : null
        }
        label={t('next')}
      />
    </>
  )
}
