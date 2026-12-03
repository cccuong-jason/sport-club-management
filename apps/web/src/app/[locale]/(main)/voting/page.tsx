import { Medal } from 'lucide-react'
import { listEvents } from '@scm/core'
import { Card, CardContent } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function VotingPage() {
  const { ctx } = await requireClub()
  const matches = (
    await listEvents(await getDb(), ctx, { type: 'match', to: new Date() })
  ).reverse()

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-heading text-3xl uppercase">Bình chọn MVP</h1>
        <p className="text-muted-foreground">
          Chọn 3 cầu thủ xuất sắc nhất sau mỗi trận. Phiếu được mã hoá; đồng đội không thấy bạn bầu
          ai.
        </p>
      </div>
      {matches.length === 0 ? (
        <p className="text-muted-foreground">Chưa có trận đấu nào đã diễn ra.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {matches.map((m) => (
            <li key={m.id}>
              <Link href={`/voting/${m.id}`} className="block">
                <Card className="transition-colors duration-fast hover:bg-muted/50">
                  <CardContent className="flex items-center gap-3 p-4">
                    <Medal className="h-6 w-6 shrink-0 text-pitch-ink" aria-hidden />
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{m.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {formatDate(m.startsAt, { weekday: true })}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
