import { attendanceReport } from '@scm/core'
import { Card, CardContent } from '@/components/ui/card'
import { getDb } from '@/lib/server/db'
import { requireAdmin } from '@/lib/server/session'

export default async function AttendanceReportPage() {
  const { ctx } = await requireAdmin()
  const report = await attendanceReport(await getDb(), ctx)
  const rows = report.rows
    .map((r) => {
      const marked = r.present + r.absent + r.unexpected
      return { ...r, marked, rate: marked ? Math.round((r.present / marked) * 100) : null }
    })
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1))

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-heading text-3xl uppercase">Báo cáo điểm danh</h1>
        <p className="text-muted-foreground">
          {report.events} sự kiện · thành viên đang hoạt động của CLB
        </p>
      </div>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-muted-foreground">Chưa có dữ liệu.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-semibold">Thành viên</th>
                  <th className="px-3 py-2 text-right font-semibold">Có mặt</th>
                  <th className="px-3 py-2 text-right font-semibold">Vắng</th>
                  <th className="px-3 py-2 text-right font-semibold">Vắng không báo</th>
                  <th className="px-3 py-2 text-right font-semibold">Tỉ lệ</th>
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
