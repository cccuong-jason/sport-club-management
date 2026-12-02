import {
  addDays,
  addMonths,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { ChevronLeft, ChevronRight, Dumbbell, Trophy } from 'lucide-react'
import { listEvents } from '@scm/core'
import { Button } from '@/components/ui/button'
import { Link } from '@/i18n/routing'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { cn } from '@/lib/utils'

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const dayKey = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d)

export default async function CalendarPage(props: { searchParams: Promise<{ m?: string }> }) {
  const { m } = await props.searchParams
  const { ctx } = await requireClub()
  const month = /^\d{4}-\d{2}$/.test(m ?? '') ? new Date(`${m}-01T00:00:00`) : new Date()
  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 1 })
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 })
  const events = await listEvents(await getDb(), ctx, {
    from: addDays(gridStart, -1),
    to: addDays(gridEnd, 1),
  })
  const byDay = new Map<string, typeof events>()
  for (const e of events) {
    const k = dayKey(e.startsAt)
    byDay.set(k, [...(byDay.get(k) ?? []), e])
  }
  const days: Date[] = []
  for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d)
  const todayKey = dayKey(new Date())
  const title = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(month)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-heading text-3xl uppercase">Lịch</h1>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" asChild>
            <Link
              href={`/calendar?m=${format(addMonths(month, -1), 'yyyy-MM')}`}
              aria-label="Tháng trước"
            >
              <ChevronLeft className="h-4 w-4" />
            </Link>
          </Button>
          <span className="min-w-36 text-center font-semibold capitalize">{title}</span>
          <Button variant="outline" size="icon" asChild>
            <Link
              href={`/calendar?m=${format(addMonths(month, 1), 'yyyy-MM')}`}
              aria-label="Tháng sau"
            >
              <ChevronRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-7 overflow-hidden rounded-lg border text-sm">
        {WEEKDAYS.map((w) => (
          <div key={w} className="border-b bg-muted px-1 py-2 text-center text-xs font-semibold">
            {w}
          </div>
        ))}
        {days.map((d) => {
          const k = format(d, 'yyyy-MM-dd')
          const items = byDay.get(k) ?? []
          return (
            <div
              key={k}
              className={cn(
                'min-h-16 border-b border-r p-1 sm:min-h-24',
                !isSameMonth(d, month) && 'bg-muted/40 text-muted-foreground',
              )}
            >
              <div
                className={cn(
                  'mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs',
                  k === todayKey && 'bg-action font-bold text-action-foreground',
                )}
              >
                {d.getDate()}
              </div>
              <ul className="space-y-1">
                {items.map((e) => (
                  <li key={e.id}>
                    <Link
                      href={`/events/${e.id}`}
                      className="flex items-center gap-1 truncate rounded bg-pitch/10 px-1 py-0.5 text-xs hover:bg-pitch/20"
                    >
                      {e.type === 'match' ? (
                        <Trophy className="h-3 w-3 shrink-0" aria-label="Trận đấu" />
                      ) : (
                        <Dumbbell className="h-3 w-3 shrink-0" aria-label="Buổi tập" />
                      )}
                      <span className="hidden truncate sm:inline">{e.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}
