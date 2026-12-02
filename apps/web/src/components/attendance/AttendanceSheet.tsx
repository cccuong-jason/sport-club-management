'use client'

import { useOptimistic, useTransition } from 'react'
import { toast } from 'sonner'
import { markAll, setOne } from '@/app/[locale]/(main)/attendance/actions'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Status = 'present' | 'absent' | 'unexpected'
export type SheetRow = { userId: string; name: string; status: Status | null }

const LABEL: Record<Status, string> = {
  present: 'Có mặt',
  absent: 'Vắng',
  unexpected: 'Vắng không báo',
}

export function AttendanceSheet({ eventId, rows }: { eventId: string; rows: SheetRow[] }) {
  const [pending, startTransition] = useTransition()
  const [optimistic, apply] = useOptimistic(
    rows,
    (state, change: { userId?: string; status: Status }) =>
      state.map((r) =>
        !change.userId || r.userId === change.userId ? { ...r, status: change.status } : r,
      ),
  )
  const counts = optimistic.reduce(
    (acc, r) => (r.status ? { ...acc, [r.status]: acc[r.status] + 1 } : acc),
    { present: 0, absent: 0, unexpected: 0 } as Record<Status, number>,
  )

  const set = (status: Status, userId?: string) =>
    startTransition(async () => {
      apply({ userId, status })
      const r = userId ? await setOne(eventId, userId, status) : await markAll(eventId, status)
      if (!r.success) toast.error(r.message)
    })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={pending} onClick={() => set('present')}>
          Tất cả có mặt
        </Button>
        <p className="ml-auto text-sm text-muted-foreground" aria-live="polite">
          {counts.present} có mặt · {counts.absent} vắng · {counts.unexpected} vắng không báo ·{' '}
          {optimistic.length - counts.present - counts.absent - counts.unexpected} chưa điểm danh
        </p>
      </div>
      <ul className="divide-y rounded-lg border">
        {optimistic.map((r) => (
          <li
            key={r.userId}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <span className="font-medium">{r.name}</span>
            <div className="grid grid-cols-3 gap-1" role="group" aria-label={`Điểm danh ${r.name}`}>
              {(Object.keys(LABEL) as Status[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={pending}
                  aria-pressed={r.status === s}
                  onClick={() => set(s, r.userId)}
                  className={cn(
                    'min-h-11 rounded-md border px-2 text-xs font-medium transition-colors duration-fast',
                    r.status === s
                      ? s === 'present'
                        ? 'border-action bg-action text-action-foreground'
                        : 'border-danger bg-danger text-danger-foreground'
                      : 'bg-background hover:bg-muted',
                  )}
                >
                  {LABEL[s]}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
