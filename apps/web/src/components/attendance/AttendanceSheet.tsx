'use client'

import { useOptimistic, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { markAll, setOne } from '@/app/[locale]/(main)/attendance/actions'
import { Dock, Panel, Segmented, StatRow } from '@/components/layout/parts'
import { useActionToast } from '@/hooks/use-action'

type Status = 'present' | 'absent' | 'unexpected'
export type SheetRow = { userId: string; name: string; status: Status | null }

const STATUSES: Status[] = ['present', 'absent', 'unexpected']

/** The roll call: the counts, a row for each member, and everybody present at once in the dock. */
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
  const unmarked = optimistic.length - counts.present - counts.absent - counts.unexpected

  const set = (status: Status, userId?: string) =>
    startTransition(async () => {
      apply({ userId, status })
      const r = userId ? await setOne(eventId, userId, status) : await markAll(eventId, status)
      if (!r.success) show(r)
    })

  return (
    <div className="with-dock">
      <div className="panels">
        <Panel>
          <div aria-live="polite">
            <StatRow
              label={t('title')}
              stats={[
                ...STATUSES.map((s) => ({ label: t(`status.${s}`), value: counts[s] })),
                { label: t('unmarked'), value: unmarked },
              ]}
            />
          </div>
        </Panel>
        <Panel id="roll" title={t('people')}>
          <ul className="roll">
            {optimistic.map((r) => (
              <li key={r.userId}>
                <span className="font-medium">{r.name}</span>
                <Segmented<Status | ''>
                  label={t('rowGroup', { name: r.name })}
                  options={STATUSES.map((id) => ({ id, label: t(`status.${id}`) }))}
                  current={r.status ?? ''}
                  onPick={(s) => {
                    if (s) set(s, r.userId)
                  }}
                />
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <Dock label={t('title')}>
        <button
          type="button"
          disabled={pending}
          className="btn btn-primary"
          onClick={() => set('present')}
        >
          {t('allPresent')}
        </button>
      </Dock>
    </div>
  )
}
