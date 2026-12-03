import { CalendarDays, Receipt, Users, Wallet } from 'lucide-react'
import {
  fundSummary,
  listEvents,
  listMembers,
  listTransactions,
  myOpenDues,
  recentEventAttendance,
} from '@scm/core'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { cn } from '@/lib/utils'

function Kpi({
  title,
  value,
  hint,
  icon: Icon,
  href,
}: {
  title: string
  value: string
  hint?: string
  icon: typeof Users
  href: string
}) {
  return (
    <Link
      href={href}
      className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Card className="h-full transition-colors duration-fast hover:bg-muted/40">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
        </CardHeader>
        <CardContent>
          <p className="text-2xl font-bold tabular-nums">{value}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </CardContent>
      </Card>
    </Link>
  )
}

export default async function DashboardPage() {
  const { session, ctx } = await requireClub()
  const db = await getDb()
  const now = new Date()
  const [summary, members, upcoming, recent, transactions, dues] = await Promise.all([
    fundSummary(db, ctx),
    listMembers(db, ctx, { statuses: ['active'] }),
    listEvents(db, ctx, { from: now, limit: 5 }),
    recentEventAttendance(db, ctx, { limit: 6, now }),
    listTransactions(db, ctx, { limit: 5 }),
    myOpenDues(db, ctx),
  ])
  const owed = dues.reduce((n, d) => n + d.amount, 0)
  const maxBar = Math.max(1, members.length, ...recent.map((r) => r.present))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-3xl uppercase">Tổng quan</h1>
        <p className="text-muted-foreground">Chào {session.name}.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi title="Số dư quỹ" value={formatVnd(summary.balance)} icon={Wallet} href="/funds" />
        <Kpi
          title="Thành viên hoạt động"
          value={String(members.length)}
          icon={Users}
          href="/team"
        />
        <Kpi
          title="Sự kiện sắp tới"
          value={String(upcoming.length)}
          hint={
            upcoming[0]
              ? `Gần nhất: ${formatDate(upcoming[0].startsAt, { weekday: true })}`
              : undefined
          }
          icon={CalendarDays}
          href="/events"
        />
        <Kpi
          title="Bạn cần nộp"
          value={formatVnd(owed)}
          hint={dues.length ? `${dues.length} khoản` : 'Không còn khoản nào'}
          icon={Receipt}
          href="/funds"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-7">
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle className="text-lg">Có mặt ở các buổi gần đây</CardTitle>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có buổi nào đã diễn ra.</p>
            ) : (
              <ul className="space-y-2" aria-label="Số người có mặt theo buổi">
                {recent.map((r) => (
                  <li
                    key={r.eventId}
                    className="grid grid-cols-[6rem_1fr_2.5rem] items-center gap-2 text-sm"
                  >
                    <span className="truncate text-muted-foreground" title={r.title}>
                      {formatDate(r.startsAt).slice(0, 5)}
                    </span>
                    <span className="h-3 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full bg-pitch"
                        style={{ width: `${(r.present / maxBar) * 100}%` }}
                      />
                    </span>
                    <span className="text-right tabular-nums">{r.present}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-lg">Sắp tới</CardTitle>
          </CardHeader>
          <CardContent>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Chưa có lịch.{' '}
                {ctx.role === 'admin' && (
                  <Link href="/events" className="text-action-ink underline">
                    Tạo sự kiện
                  </Link>
                )}
              </p>
            ) : (
              <ul className="divide-y text-sm">
                {upcoming.map((e) => (
                  <li key={e.id}>
                    <Link
                      href={`/events/${e.id}`}
                      className="flex justify-between gap-2 py-2 hover:underline"
                    >
                      <span className="truncate font-medium">{e.title}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {formatDate(e.startsAt, { weekday: true })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Giao dịch gần đây</CardTitle>
        </CardHeader>
        <CardContent>
          {transactions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có giao dịch.</p>
          ) : (
            <ul className="divide-y text-sm">
              {transactions.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0 truncate">
                    {t.reason ?? t.category ?? (t.type === 'expense' ? 'Chi' : 'Thu')}
                    {t.memberName ? (
                      <span className="text-muted-foreground"> · {t.memberName}</span>
                    ) : null}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 font-semibold tabular-nums',
                      t.type === 'expense' ? 'text-danger' : 'text-success',
                    )}
                  >
                    {t.type === 'expense' ? '−' : '+'}
                    {formatVnd(t.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
