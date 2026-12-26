import { getLocale, getTranslations } from 'next-intl/server'
import { SCORING, listSeasons, seasonStandings } from '@scm/core'
import { CreateSeasonForm } from '@/components/seasons/CreateSeasonForm'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate, intlLocale } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { cn } from '@/lib/utils'

export default async function SeasonsPage(props: { searchParams: Promise<{ season?: string }> }) {
  const { season: seasonParam } = await props.searchParams
  const { ctx } = await requireClub()
  const db = await getDb()
  const seasons = await listSeasons(db, ctx)
  const selected = seasons.find((s) => s.id === seasonParam) ?? null
  const rows = await seasonStandings(db, ctx, selected?.id ?? null)
  const t = await getTranslations('Seasons')
  const locale = await getLocale()
  const fmt = new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 })

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('scoring', {
            first: SCORING.placement[1],
            second: SCORING.placement[2],
            third: SCORING.placement[3],
            present: SCORING.attendance.present,
            divisor: SCORING.seasonAttendanceDivisor,
          })}
        </p>
      </div>

      {ctx.role === 'admin' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('createTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateSeasonForm />
          </CardContent>
        </Card>
      )}

      <nav className="flex flex-wrap gap-2" aria-label={t('chooseSeason')}>
        {[{ id: '', name: t('all') }, ...seasons].map((s) => (
          <Link
            key={s.id || 'all'}
            href={s.id ? `/seasons?season=${s.id}` : '/seasons'}
            aria-current={(selected?.id ?? '') === s.id ? 'page' : undefined}
            className={cn(
              'rounded-full border px-3 py-1.5 text-sm',
              (selected?.id ?? '') === s.id
                ? 'border-action bg-action text-action-foreground'
                : 'hover:bg-muted',
            )}
          >
            {s.name}
          </Link>
        ))}
      </nav>
      {selected && (
        <p className="text-sm text-muted-foreground">
          {formatDate(selected.startDate, locale)} – {formatDate(selected.endDate, locale)}
        </p>
      )}

      <Card>
        <CardContent className="overflow-x-auto p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-muted-foreground">{t('noMembers')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">{t('columns.player')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.mvp')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.present')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.attendance')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r, i) => (
                  <tr key={r.userId}>
                    <td className="px-3 py-2 font-heading text-lg">{i + 1}</td>
                    <td className="px-3 py-2 font-medium">{r.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.mvpPoints}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.present}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {fmt.format(r.attendancePoints)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {fmt.format(r.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
