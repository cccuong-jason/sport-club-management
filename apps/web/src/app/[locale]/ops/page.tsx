import { getLocale, getTranslations } from 'next-intl/server'
import { getOpsOverview } from '@scm/core'
import { Empty, PageTitle, StatusBadge, OpsTable } from '@/components/ops/ui'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Link } from '@/i18n/routing'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'

export default async function OpsOverviewPage() {
  await requireStaff('viewer')
  const [o, t, sport, locale] = await Promise.all([
    getOpsOverview(await getDb()),
    getTranslations('Ops'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const n = new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'vi-VN')
  const runs = ['running', 'succeeded', 'failed', 'stopped'] as const
  const queue = [
    ['frontierDue', o.queue.frontierDue],
    ['frontierClaimed', o.queue.frontierClaimed],
    ['cellsDue', o.queue.cellsDue],
    ['cellsRunning', o.queue.cellsRunning],
    ['jobsPending', o.queue.jobsPending],
    ['runRequestsPending', o.queue.runRequestsPending],
  ] as const
  // Per sport (ADR 0058): the country's rows, then venues per province and sport.
  const country = o.coverage.sports.filter((r) => r.provinceId === '*')
  const provinceRows = o.coverage.sports.filter((r) => r.provinceId !== '*')
  const places = [...new Set(provinceRows.map((r) => r.provinceId))]
  const venuesAt = new Map(provinceRows.map((r) => [`${r.provinceId}|${r.sport}`, r.venues]))
  return (
    <>
      <PageTitle
        title={t('overview.title')}
        description={t('overview.asOf', { at: formatDateTime(o.asOf, locale) })}
      />
      <section aria-labelledby="ops-runs24h" className="space-y-3">
        <h2 id="ops-runs24h" className="text-lg font-semibold">
          {t('overview.runs24h')}
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {runs.map((s) => (
            <Card key={s}>
              <CardHeader className="pb-1">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  {t(`status.${s}`)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">{n.format(o.runs24h[s])}</CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="ops-queue" className="space-y-3">
        <h2 id="ops-queue" className="text-lg font-semibold">
          {t('overview.queue')}
        </h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {queue.map(([k, v]) => (
            <div key={k} className="rounded-md border p-3">
              <dt className="text-xs text-muted-foreground">{t(`overview.queueItems.${k}`)}</dt>
              <dd className="text-xl font-semibold">{n.format(v)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="ops-blocked" className="space-y-3">
        <h2 id="ops-blocked" className="text-lg font-semibold">
          {t('overview.blocked')}
        </h2>
        {o.blocked.length === 0 ? (
          <Empty>{t('overview.noBlocked')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.source')}</TableHead>
                <TableHead>{t('columns.kind')}</TableHead>
                <TableHead>{t('columns.code')}</TableHead>
                <TableHead className="text-right">{t('columns.count')}</TableHead>
                <TableHead>{t('columns.lastSeen')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {o.blocked.map((b) => (
                <TableRow key={`${b.sourceId}|${b.code}`}>
                  <TableCell className="font-mono">{b.sourceId}</TableCell>
                  <TableCell>{t(`blockKinds.${b.kind}`)}</TableCell>
                  <TableCell className="font-mono text-xs">{b.code}</TableCell>
                  <TableCell className="text-right">{n.format(b.count)}</TableCell>
                  <TableCell>{formatDateTime(b.lastSeenAt, locale)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
      </section>

      <section aria-labelledby="ops-failures" className="space-y-3">
        <h2 id="ops-failures" className="text-lg font-semibold">
          {t('overview.failures')}
        </h2>
        {o.recentFailures.length === 0 ? (
          <Empty>{t('overview.noFailures')}</Empty>
        ) : (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.started')}</TableHead>
                <TableHead>{t('columns.source')}</TableHead>
                <TableHead>{t('columns.area')}</TableHead>
                <TableHead>{t('columns.code')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {o.recentFailures.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link href={`/ops/runs/${r.id}`} className="underline underline-offset-4">
                      {formatDateTime(r.startedAt, locale)}
                    </Link>
                  </TableCell>
                  <TableCell className="font-mono">{r.sourceId ?? r.source}</TableCell>
                  <TableCell>{r.areaId}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {r.stopReason ?? r.lastErrorCode ?? ''}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
      </section>

      <section aria-labelledby="ops-recent" className="space-y-3">
        <h2 id="ops-recent" className="text-lg font-semibold">
          {t('overview.recent')}
        </h2>
        {o.recentRuns.length === 0 ? (
          <Empty>{t('runs.empty')}</Empty>
        ) : (
          <ul className="divide-y rounded-md border">
            {o.recentRuns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <StatusBadge status={r.status} label={t(`status.${r.status}`)} />
                <Link href={`/ops/runs/${r.id}`} className="font-mono underline underline-offset-4">
                  {r.sourceId ?? r.source}
                </Link>
                <span>{r.areaId}</span>
                <span className="ml-auto text-muted-foreground">
                  {formatDateTime(r.startedAt, locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ops-coverage" className="space-y-3">
        <h2 id="ops-coverage" className="text-lg font-semibold">
          {t('overview.coverage')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {o.coverage.asOf
            ? t('overview.coverageAsOf', {
                at: formatDateTime(o.coverage.asOf, locale),
                venues: n.format(o.coverage.totals.venues),
              })
            : t('overview.coverageNever')}
        </p>
        {o.coverage.provinces.length > 0 && (
          <OpsTable>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.province')}</TableHead>
                <TableHead className="text-right">{t('columns.venues')}</TableHead>
                <TableHead className="text-right">{t('columns.withPrice')}</TableHead>
                <TableHead className="text-right">{t('columns.withPhone')}</TableHead>
                <TableHead className="text-right">{t('columns.withLocation')}</TableHead>
                <TableHead className="text-right">{t('columns.verified')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {o.coverage.provinces.map((p) => (
                <TableRow key={p.provinceId}>
                  <TableCell className="font-mono">{p.provinceId}</TableCell>
                  <TableCell className="text-right">{n.format(p.venues)}</TableCell>
                  <TableCell className="text-right">{n.format(p.withPrice)}</TableCell>
                  <TableCell className="text-right">{n.format(p.withPhone)}</TableCell>
                  <TableCell className="text-right">{n.format(p.withLocation)}</TableCell>
                  <TableCell className="text-right">{n.format(p.verified)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OpsTable>
        )}
        {country.length > 0 && (
          <>
            <h3 className="pt-2 text-base font-semibold">{t('overview.sports')}</h3>
            <OpsTable>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.sport')}</TableHead>
                  <TableHead className="text-right">{t('columns.venues')}</TableHead>
                  <TableHead className="text-right">{t('columns.publishable')}</TableHead>
                  <TableHead className="text-right">{t('columns.withPrice')}</TableHead>
                  <TableHead className="text-right">{t('columns.withCourts')}</TableHead>
                  <TableHead className="text-right">{t('columns.withSurface')}</TableHead>
                  <TableHead className="text-right">{t('columns.withCover')}</TableHead>
                  <TableHead className="text-right">{t('columns.withContact')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {country.map((r) => (
                  <TableRow key={r.sport}>
                    <TableCell>{sport(r.sport)}</TableCell>
                    <TableCell className="text-right">{n.format(r.venues)}</TableCell>
                    <TableCell className="text-right">{n.format(r.publishable)}</TableCell>
                    <TableCell className="text-right">{n.format(r.withPrice)}</TableCell>
                    <TableCell className="text-right">{n.format(r.withCourts)}</TableCell>
                    <TableCell className="text-right">{n.format(r.withSurface)}</TableCell>
                    <TableCell className="text-right">{n.format(r.withCover)}</TableCell>
                    <TableCell className="text-right">{n.format(r.withContact)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </OpsTable>
            <h3 className="pt-2 text-base font-semibold">{t('overview.sportsByProvince')}</h3>
            <p className="text-sm text-muted-foreground">{t('overview.sportsByProvinceHint')}</p>
            <OpsTable>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.province')}</TableHead>
                  {country.map((r) => (
                    <TableHead key={r.sport} className="text-right">
                      {sport(r.sport)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {places.map((p) => (
                  <TableRow key={p}>
                    <TableCell className="font-mono">{p}</TableCell>
                    {country.map(({ sport: s }) => {
                      const venues = venuesAt.get(`${p}|${s}`) ?? 0
                      return (
                        <TableCell
                          key={s}
                          className={`text-right ${venues === 0 ? 'bg-muted text-muted-foreground' : ''}`}
                        >
                          {n.format(venues)}
                        </TableCell>
                      )
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </OpsTable>
          </>
        )}
      </section>
    </>
  )
}
