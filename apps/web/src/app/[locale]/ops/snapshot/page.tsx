import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { getOpsSnapshot, isOpsPortalError, snapshotBytesFromEnv } from '@scm/core'
import { one, PageTitle } from '@/components/ops/ui'
import { Link } from '@/i18n/routing'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'

type Search = Promise<Record<string, string | string[] | undefined>>

/** A stored document as text, personal data masked (ADR 0044). Never rendered as HTML. */
export default async function OpsSnapshotPage({ searchParams }: { searchParams: Search }) {
  await requireStaff('viewer')
  const key = one((await searchParams).key)
  if (!key) notFound()
  const db = await getDb()
  const [t, locale] = await Promise.all([getTranslations('Ops'), getLocale()])
  let view
  try {
    view = await getOpsSnapshot(db, snapshotBytesFromEnv(db, process.env), key)
  } catch (e) {
    if (isOpsPortalError(e) && e.problemCode === 'snapshot_store_unavailable') {
      return (
        <>
          <PageTitle title={t('snapshot.title')} />
          <p role="status" className="text-sm text-muted-foreground">
            {t('snapshot.noStore')}
          </p>
        </>
      )
    }
    if (isOpsPortalError(e)) notFound()
    throw e
  }
  const c = view.content
  return (
    <>
      <PageTitle title={t('snapshot.title')} description={view.url ?? view.sourceRef} />
      <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">{t('columns.kind')}</dt>
          <dd className="break-all">{view.contentType}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('columns.http')}</dt>
          <dd>{view.httpStatus ?? '-'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('columns.fetched')}</dt>
          <dd>{formatDateTime(view.fetchedAt, locale)}</dd>
        </div>
        {view.runId && (
          <div>
            <dt className="text-muted-foreground">{t('snapshot.run')}</dt>
            <dd>
              <Link href={`/ops/runs/${view.runId}`} className="underline underline-offset-4">
                {t('snapshot.openRun')}
              </Link>
            </dd>
          </div>
        )}
      </dl>
      {c.kind === 'text' ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t('snapshot.redacted', {
              email: c.redacted.email,
              phone: c.redacted.phone,
              idNumber: c.redacted.idNumber,
              profile: c.redacted.profile,
            })}
            {c.redacted.venuePhonesShown > 0 &&
              ` ${t('snapshot.venuePhonesShown', { count: c.redacted.venuePhonesShown })}`}
            {c.truncated && ` ${t('snapshot.truncated')}`}
          </p>
          <pre
            tabIndex={0}
            className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted p-3 font-mono text-xs"
          >
            {c.text}
          </pre>
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {t(c.kind === 'gone' ? 'snapshot.gone' : 'snapshot.binary')}
        </p>
      )}
    </>
  )
}
