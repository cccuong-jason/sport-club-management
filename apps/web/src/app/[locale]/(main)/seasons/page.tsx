import { SCORING, listSeasons, seasonStandings } from '@scm/core'
import { CreateSeasonForm } from '@/components/seasons/CreateSeasonForm'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { cn } from '@/lib/utils'

const fmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

export default async function SeasonsPage(props: { searchParams: Promise<{ season?: string }> }) {
  const { season: seasonParam } = await props.searchParams
  const { ctx } = await requireClub()
  const db = await getDb()
  const seasons = await listSeasons(db, ctx)
  const selected = seasons.find((s) => s.id === seasonParam) ?? null
  const rows = await seasonStandings(db, ctx, selected?.id ?? null)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-3xl uppercase">Mùa giải & bảng xếp hạng</h1>
        <p className="text-muted-foreground">
          Điểm = điểm MVP (hạng 1/2/3 = {SCORING.placement[1]}/{SCORING.placement[2]}/
          {SCORING.placement[3]}) + điểm chuyên cần (có mặt = {SCORING.attendance.present} ÷{' '}
          {SCORING.seasonAttendanceDivisor}).
        </p>
      </div>

      {ctx.role === 'admin' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Tạo mùa giải</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateSeasonForm />
          </CardContent>
        </Card>
      )}

      <nav className="flex flex-wrap gap-2" aria-label="Chọn mùa giải">
        {[{ id: '', name: 'Tất cả' }, ...seasons].map((s) => (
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
          {formatDate(selected.startDate)} – {formatDate(selected.endDate)}
        </p>
      )}

      <Card>
        <CardContent className="overflow-x-auto p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-muted-foreground">Chưa có thành viên đang hoạt động.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">Cầu thủ</th>
                  <th className="px-3 py-2 text-right font-semibold">MVP</th>
                  <th className="px-3 py-2 text-right font-semibold">Có mặt</th>
                  <th className="px-3 py-2 text-right font-semibold">Chuyên cần</th>
                  <th className="px-3 py-2 text-right font-semibold">Tổng</th>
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
