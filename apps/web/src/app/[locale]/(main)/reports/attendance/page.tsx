import { getTranslations } from 'next-intl/server'
import { attendanceReport } from '@scm/core'
import { Card, CardContent } from '@/components/ui/card'
import { getDb } from '@/lib/server/db'
import { requireAdmin } from '@/lib/server/session'

export default async function AttendanceReportPage() {
  const { ctx } = await requireAdmin()
  const report = await attendanceReport(await getDb(), ctx, { to: new Date() })
  const rows = report.rows
    .map((r) => {
      const marked = r.present + r.absent + r.unexpected
      return { ...r, marked, rate: marked ? Math.round((r.present / marked) * 100) : null }
    })
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1))
  const t = await getTranslations('Reports.attendance')

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('summary', { events: report.events })}
        </p>
      </div>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-muted-foreground">{t('empty')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-semibold">{t('columns.member')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.present')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.absent')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.unexpected')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('columns.rate')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.userId}>
                    <td className="px-3 py-2 font-medium">{r.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.present}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.absent}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.unexpected}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.rate === null ? '—' : `${r.rate}%`}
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
