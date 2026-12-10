import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import {
  getVenueVerdicts,
  listedVenuePhones,
  opsVenueLabels,
  phoneCandidates,
  redactPii,
} from '@scm/core'
import { Empty, OpsTable, PageTitle, StatusBadge } from '@/components/ops/ui'
import { Badge } from '@/components/ui/badge'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Link } from '@/i18n/routing'
import { formatDateTime, intlLocale } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A fact value as short text: strings as they are, anything else as compact JSON. */
function shown(value: unknown): string {
  if (value === null || value === undefined) return '-'
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  return s.length > 140 ? `${s.slice(0, 139)}…` : s
}

/** One venue's verdicts per field and the judge's latest answers (ADR 0045). Read-only. */
export default async function OpsVenueVerdictsPage({
  params,
}: {
  params: Promise<{ venueId: string }>
}) {
  await requireStaff('viewer')
  const { venueId } = await params
  if (!UUID.test(venueId)) notFound()
  const db = await getDb()
  const view = await getVenueVerdicts(db, venueId, { judgements: 30 }).catch((e: unknown) => {
    if ((e as { code?: unknown }).code === 'not_found') return null
    throw e
  })
  if (!view) notFound()
  const [labels, t, tName, locale] = await Promise.all([
    opsVenueLabels(db, [view.venueId]),
    getTranslations('Ops'),
    getTranslations('VenueName.generated'),
    getLocale(),
  ])
  // Quotes come from crawled pages: personal data stays masked, as in the snapshot viewer;
  // numbers a venue lists publicly stay visible (owner decision 2026-12-11).
  const quoteText = view.judgements.flatMap((j) => j.quotes.map((q) => q.text)).join('\n')
  const listed = await listedVenuePhones(db, phoneCandidates(quoteText))
  const l = labels.get(view.venueId)
  const name =
    l?.displayName || (l?.nameLabel ? tName(l.nameLabel.key, l.nameLabel.params) : l?.slug) || ''
  const pct = new Intl.NumberFormat(intlLocale(locale), {
    style: 'percent',
    maximumFractionDigits: 0,
  })

  return (
    <>
      <div className="space-y-2">
        <Link href="/ops/verification" className="text-sm underline underline-offset-4">
          {t('verification.back')}
        </Link>
        <PageTitle
          title={t('verification.venueTitle', { name: name || view.venueId })}
          description={l ? l.slug : undefined}
        />
      </div>

      <section aria-labelledby="ops-venue-verdicts" className="space-y-3">
        <h2 id="ops-venue-verdicts" className="text-lg font-semibold">
          {t('verification.verdicts')}
        </h2>
        {view.verdicts.length === 0 ? (
          <Empty>{t('verification.noVenueVerdicts')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.field')}</TableHead>
                <TableHead>{t('columns.value')}</TableHead>
                <TableHead>{t('columns.verdict')}</TableHead>
                <TableHead className="text-right">{t('columns.families')}</TableHead>
                <TableHead>{t('columns.judge')}</TableHead>
                <TableHead>{t('columns.newest')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.verdicts.map((v) => (
                <TableRow key={`${v.field}:${v.factKey}`}>
                  <TableCell className="font-mono">
                    {v.field}
                    {v.factKey && (
                      <span className="text-xs text-muted-foreground"> {v.factKey}</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-xs break-words">{shown(v.value)}</TableCell>
                  <TableCell>
                    <Badge variant={v.verdict === 'conflicting' ? 'destructive' : 'outline'}>
                      {t(`verdicts.${v.verdict}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {t('verification.families', {
                      support: v.families,
                      rivals: v.rivalFamilies,
                    })}
                  </TableCell>
                  <TableCell>{v.judge ? t(`judgeAnswers.${v.judge.assessment}`) : '-'}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {v.newestAt ? formatDateTime(v.newestAt, locale) : '-'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
      </section>

      <section aria-labelledby="ops-judgements" className="space-y-3">
        <h2 id="ops-judgements" className="text-lg font-semibold">
          {t('verification.judgements')}
        </h2>
        {view.judgements.length === 0 ? (
          <Empty>{t('verification.noJudgements')}</Empty>
        ) : (
          <ul className="space-y-3">
            {view.judgements.map((j) => (
              <li key={j.id} className="space-y-2 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{j.field}</span>
                  <span>
                    {j.answer ? t(`judgeAnswers.${j.answer}`) : t('verification.noAnswer')}
                  </span>
                  {j.confidence !== null && (
                    <span className="text-muted-foreground">
                      {t('verification.confidence', { value: pct.format(j.confidence) })}
                    </span>
                  )}
                  <span className="ml-auto">
                    <StatusBadge
                      status={j.accepted ? 'succeeded' : 'stopped'}
                      label={
                        j.accepted
                          ? t('verification.accepted')
                          : t('verification.rejectedBecause', {
                              reason: j.rejectionReason ?? '-',
                            })
                      }
                    />
                  </span>
                </div>
                {j.quotes.map((q, i) => (
                  <blockquote
                    key={i}
                    className="border-l-2 pl-3 text-muted-foreground [overflow-wrap:anywhere]"
                  >
                    {redactPii(q.text, listed).text}
                  </blockquote>
                ))}
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(j.createdAt, locale)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
