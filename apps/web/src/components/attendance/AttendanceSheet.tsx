'use client'

import { useOptimistic, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { markAll, setOne } from '@/app/[locale]/(main)/attendance/actions'
import { Button } from '@/components/ui/button'
import { useActionToast } from '@/hooks/use-action'
import { cn } from '@/lib/utils'

type Status = 'present' | 'absent' | 'unexpected'
export type SheetRow = { userId: string; name: string; status: Status | null }

const STATUSES: Status[] = ['present', 'absent', 'unexpected']

export function AttendanceSheet({ eventId, rows }: { eventId: string; rows: SheetRow[] }) {
  const [pending, startTransition] = useTransition()
  const t = useTranslations('Attendance')
  const show = useActionToast()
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
      if (!r.success) show(r)
    })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={pending} onClick={() => set('present')}>
          {t('allPresent')}
        </Button>
        <p className="info-label ml-auto text-muted-foreground" aria-live="polite">
          {t('counts', {
            ...counts,
            unmarked: optimistic.length - counts.present - counts.absent - counts.unexpected,
          })}
        </p>
      </div>
      <ul className="divide-y rounded-lg border">
        {optimistic.map((r) => (
          <li
            key={r.userId}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <span className="font-medium">{r.name}</span>
            <div
              className="grid grid-cols-3 gap-1"
              role="group"
              aria-label={t('rowGroup', { name: r.name })}
            >
              {STATUSES.map((s) => (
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
                      : 'bg-surface-raised hover:bg-muted',
                  )}
                >
                  {t(`status.${s}`)}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
