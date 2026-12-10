import { getLocale, getTranslations } from 'next-intl/server'
import { FieldVerdictKind, VerifiedField } from '@scm/contract'
import {
  getJudgeBudget,
  listJudgeRuns,
  listVenuesByVerdict,
  opsVenueLabels,
  verdictDistribution,
} from '@scm/core'
import { Empty, NextPage, one, OpsTable, PageTitle, qs, StatusBadge } from '@/components/ops/ui'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Link } from '@/i18n/routing'
import { formatDateTime, intlLocale } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { opsConfig, requireStaff } from '@/lib/server/staff'

type Search = Promise<Record<string, string | string[] | undefined>>

const VERDICTS = FieldVerdictKind.options

/**
 * Crawl-only verification (ADR 0045): how many facts carry each verdict per field, the venues
 * behind one count, and the LLM judge's budget and runs. Read-only.
 */
export default async function OpsVerificationPage({ searchParams }: { searchParams: Search }) {
  await requireStaff('viewer')
  const sp = await searchParams
  const field = VerifiedField.safeParse(one(sp.field))
  const verdict = FieldVerdictKind.safeParse(one(sp.verdict))
  const db = await getDb()
  const config = await opsConfig()
  const [counts, budget, runs, t, tName, locale] = await Promise.all([
    verdictDistribution(db),
    getJudgeBudget(db, { config: (await config.get('crawl_verification')).judge }),
    listJudgeRuns(db, { limit: 10, before: one(sp.runs) }),
    getTranslations('Ops'),
    getTranslations('VenueName.generated'),
    getLocale(),
  ])
  const list =
    field.success && verdict.success
      ? await listVenuesByVerdict(db, {
          field: field.data,
          verdict: verdict.data,
          limit: 25,
          before: one(sp.before),
        })
      : null
  const labels = await opsVenueLabels(db, list?.items.map((i) => i.venueId) ?? [])
  const num = new Intl.NumberFormat(intlLocale(locale))
  const usd = new Intl.NumberFormat(intlLocale(locale), {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 4,
  })
  const fields = VerifiedField.options.filter((f) => counts.some((c) => c.field === f))
  const cell = (f: string, v: string) => counts.find((c) => c.field === f && c.verdict === v)

  return (
    <>
      <PageTitle title={t('verification.title')} description={t('verification.description')} />

      <section aria-labelledby="ops-verdicts" className="space-y-3">
        <h2 id="ops-verdicts" className="text-lg font-semibold">
          {t('verification.distribution')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('verification.distributionHelp')}</p>
        {fields.length === 0 ? (
          <Empty>{t('verification.noVerdicts')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.field')}</TableHead>
                {VERDICTS.map((v) => (
                  <TableHead key={v} className="text-right">
                    {t(`verdicts.${v}`)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {fields.map((f) => (
                <TableRow key={f}>
                  <TableCell className="font-mono">{f}</TableCell>
                  {VERDICTS.map((v) => {
                    const c = cell(f, v)
                    return (
                      <TableCell key={v} className="text-right tabular-nums">
                        {c ? (
                          <Link
                            href={`/ops/verification${qs({ field: f, verdict: v })}`}
                            className="underline underline-offset-4"
                          >
                            {t('verification.factsVenues', {
                              facts: num.format(c.facts),
                              venues: num.format(c.venues),
                            })}
                            {/* Visible text first, so the name starts with what is shown. */}
                            <span className="sr-only">
                              {' '}
                              {t('verification.openCount', {
                                field: f,
                                verdict: t(`verdicts.${v}`),
                              })}
                            </span>
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    )
                  })}
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
      </section>

      {list && field.success && verdict.success && (
        <section aria-labelledby="ops-verdict-venues" className="space-y-3">
          <h2 id="ops-verdict-venues" className="text-lg font-semibold">
            {t('verification.venuesWith', {
              field: field.data,
              verdict: t(`verdicts.${verdict.data}`),
            })}
          </h2>
          {list.items.length === 0 ? (
            <Empty>{t('verification.noVenues')}</Empty>
          ) : (
            <ul className="divide-y rounded-md border">
              {list.items.map((i) => {
                const l = labels.get(i.venueId)
                const name =
                  l?.displayName ||
                  (l?.nameLabel ? tName(l.nameLabel.key, l.nameLabel.params) : l?.slug) ||
                  i.venueId
                return (
                  <li key={i.venueId} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                    <Link
                      href={`/ops/verification/${i.venueId}`}
                      className="font-medium underline underline-offset-4"
                    >
                      {name}
                    </Link>
                    {l && <span className="font-mono text-xs text-muted-foreground">{l.slug}</span>}
                    <span className="ml-auto text-muted-foreground">
                      {t('verification.facts', { count: i.facts })}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          <NextPage
            href={
              list.nextCursor
                ? `/ops/verification${qs({ field: field.data, verdict: verdict.data, before: list.nextCursor })}`
                : null
            }
            label={t('next')}
          />
        </section>
      )}

      <section aria-labelledby="ops-judge" className="space-y-3">
        <h2 id="ops-judge" className="text-lg font-semibold">
          {t('verification.judge')}
        </h2>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {t('verification.budget', { day: budget.day })}
              {budget.exhausted && (
                <Badge variant="destructive">{t('verification.exhausted')}</Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-2 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">{t('verification.tokens')}</dt>
                <dd className="tabular-nums">
                  {num.format(budget.tokensUsed)} / {num.format(budget.tokenLimit)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('verification.cost')}</dt>
                <dd className="tabular-nums">
                  {usd.format(budget.costMicrosUsed / 1_000_000)} /{' '}
                  {usd.format(budget.costMicrosLimit / 1_000_000)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('verification.calls')}</dt>
                <dd className="tabular-nums">{num.format(budget.calls)}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>
        {runs.items.length === 0 ? (
          <Empty>{t('verification.noRuns')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.started')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
                <TableHead>{t('columns.model')}</TableHead>
                <TableHead className="text-right">{t('verification.calls')}</TableHead>
                <TableHead className="text-right">{t('columns.accepted')}</TableHead>
                <TableHead className="text-right">{t('columns.rejected')}</TableHead>
                <TableHead className="text-right">{t('verification.tokens')}</TableHead>
                <TableHead className="text-right">{t('verification.cost')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">
                    {formatDateTime(r.startedAt, locale)}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={r.status} label={t(`judgeStatus.${r.status}`)} />
                    {(r.stopReason ?? r.errorCode) && (
                      <div className="font-mono text-xs text-muted-foreground">
                        {r.stopReason ?? r.errorCode}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.model}</TableCell>
                  <TableCell className="text-right tabular-nums">{num.format(r.calls)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {num.format(r.accepted)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {num.format(r.rejected)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {num.format(r.inputTokens + r.outputTokens)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {usd.format(r.costMicros / 1_000_000)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
        <NextPage
          href={runs.nextCursor ? `/ops/verification${qs({ runs: runs.nextCursor })}` : null}
          label={t('next')}
        />
      </section>
    </>
  )
}
