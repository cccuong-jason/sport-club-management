'use client'

import { useTranslations } from 'next-intl'
import { useOptimistic, useTransition, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { MatchAttendanceState } from '@scm/contract'
import { answerMatchAttendance } from '@/app/[locale]/(main)/matches/actions'
import { useActionMessage } from '@/hooks/use-action'
import { cn } from '@/lib/utils'

/** The viewer's answer for a match and their own side's count (ADR 0056). */
export type Attendance = {
  clubId: string
  matchId: string
  mine: MatchAttendanceState
  going: number
  /** Active members of the viewer's club: core has no squad selection. */
  roster: number
  /** False once answers are closed: the count stays, the buttons go. */
  open: boolean
}

/**
 * The lower half of the next match: the venue (drawn by the server) beside how many confirmed,
 * what the viewer still has to do, and the buttons. An answer shows at once and falls back when
 * the server refuses it; the toast offers to undo it.
 */
export function AnswerPanel({
  venue,
  attendance: a,
  note,
  directions,
}: {
  venue: ReactNode
  attendance: Attendance | null
  note: string | null
  directions: string | null
}) {
  const t = useTranslations('Home.next')
  const message = useActionMessage()
  const [pending, start] = useTransition()
  const [mine, setMine] = useOptimistic(a?.mine ?? 'pending')

  const answer = (next: MatchAttendanceState, previous: MatchAttendanceState | null) =>
    start(async () => {
      if (!a) return
      setMine(next)
      const r = await answerMatchAttendance(a.clubId, a.matchId, next)
      if (!r.success) toast.error(message(r))
      else
        toast.success(message(r), {
          action:
            previous === null
              ? undefined
              : { label: t('undo'), onClick: () => answer(previous, null) },
        })
    })

  const going = a ? a.going + Number(mine === 'going') - Number(a.mine === 'going') : 0
  const canAnswer = a?.open === true
  const todo = canAnswer && mine === 'pending'
  // Not `disabled`: the button just pressed keeps the keyboard focus.
  const button = (state: 'going' | 'absent', label: string, className: string) => (
    <button
      type="button"
      aria-pressed={mine === state}
      aria-disabled={pending || mine === state || undefined}
      onClick={() => {
        if (!pending && mine !== state) answer(state, mine)
      }}
      className={cn('btn', className)}
    >
      {label}
    </button>
  )

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        {venue}
        {a && (
          <p className="text-[0.8125rem] text-muted-foreground" data-confirmed>
            <b className="numerals text-base text-foreground">
              {going}/{a.roster}
            </b>{' '}
            {t('confirmed')}
          </p>
        )}
      </div>

      {(todo || note) && (
        <p
          data-todo={todo || undefined}
          className={cn(
            'break-words px-3 py-2 text-[0.8125rem]',
            todo
              ? 'bg-warning/10 font-semibold text-warning shadow-[inset_3px_0_0_hsl(var(--warning))]'
              : 'bg-surface-raised',
          )}
        >
          {todo && t('pending')}
          {note && (
            <span className="font-normal text-foreground" data-organiser-note>
              {todo && ' · '}
              {note}
            </span>
          )}
        </p>
      )}

      {(canAnswer || directions) && (
        <div className="grid grid-cols-2 gap-2 card-wide:auto-cols-fr card-wide:grid-flow-col card-wide:grid-cols-none">
          {canAnswer &&
            button(
              'going',
              mine === 'going' ? t('going') : t('confirm'),
              // Answered: a status, not a button.
              mine === 'going' ? 'bg-success/10 text-success' : 'btn-primary',
            )}
          {directions && (
            <a
              href={directions}
              target="_blank"
              rel="noreferrer"
              className={cn('btn btn-secondary', !canAnswer && 'col-span-2 card-wide:col-span-1')}
            >
              {t('directions')}
            </a>
          )}
          {canAnswer &&
            button(
              'absent',
              mine === 'absent' ? t('absent') : t('decline'),
              cn('btn-ghost', directions && 'col-span-2 card-wide:col-span-1'),
            )}
        </div>
      )}
    </>
  )
}
