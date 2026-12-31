import { getTranslations } from 'next-intl/server'
import { attendanceReport } from '@scm/core'
import { Panel } from '@/components/layout/parts'
import { getDb } from '@/lib/server/db'
import { requireAdmin } from '@/lib/server/session'

export default async function AttendanceReportPage() {
  const { ctx } = await requireAdmin()
  const [report, t] = await Promise.all([
    attendanceReport(await getDb(), ctx),
    getTranslations('Reports.attendance'),
  ])
  const rows = report.rows
    .map((r) => {
      const marked = r.present + r.absent + r.unexpected
      return { ...r, marked, rate: marked ? Math.round((r.present / marked) * 100) : null }
    })
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1))

  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t('title')}</h1>
      </div>
      <Panel>
        <p className="panel-note mt-0">{t('summary', { events: report.events })}</p>
        {rows.length === 0 ? (
          <p className="panel-note mt-0">{t('empty')}</p>
        ) : (
          <table className="info-table club-table">
            <thead>
              <tr>
                <th data-words>{t('columns.member')}</th>
                <th data-part>{t('columns.present')}</th>
                <th data-part>{t('columns.absent')}</th>
                <th data-part>{t('columns.unexpected')}</th>
                <th>{t('columns.rate')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.userId}>
                  <td data-words>
                    {r.name}
                    <small>
                      {r.marked === 0
                        ? t('unmarked')
                        : t('parts', {
                            present: r.present,
                            absent: r.absent,
                            unexpected: r.unexpected,
                          })}
                    </small>
                  </td>
                  <td data-part>{r.present}</td>
                  <td data-part>{r.absent}</td>
                  <td data-part>{r.unexpected}</td>
                  <td data-big>{r.rate === null ? '\u2013' : `${r.rate}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  )
}
