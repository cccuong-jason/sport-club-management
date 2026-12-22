'use client'

import { useTranslations } from 'next-intl'
import { createContext, useContext, useOptimistic, useTransition, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { MatchAttendanceState } from '@scm/contract'
import { answerMatchAttendance } from '@/app/[locale]/(main)/matches/actions'
import { useActionMessage } from '@/hooks/use-action'
import { cn } from '@/lib/utils'

/** The viewer's answer for a match and how many of each side are going (ADR 0056). */
export type Attendance = {
  clubId: string
  matchId: string
  mine: MatchAttendanceState
  /** Going in the viewer's team, the viewer included. */
  going: number
  opponentGoing: number
  /** False once answers are closed: the count stays, the buttons go. */
  open: boolean
}

type Answering = {
  attendance: Attendance
  mine: MatchAttendanceState
  pending: boolean
  answer: (next: MatchAttendanceState, previous: MatchAttendanceState | null) => void
}
const AnsweringContext = createContext<Answering | null>(null)

/**
 * Shares the viewer's answer between the team's count and the buttons. An answer shows at once
 * and falls back when the server refuses it; the toast offers to undo it.
 */
export function AnswerProvider({
  attendance: a,
  children,
}: {
  attendance: Attendance | null
  children: ReactNode
}) {
  const t = useTranslations('Home.next')
  const message = useActionMessage()
  const [pending, start] = useTransition()
  const [mine, setMine] = useOptimistic(a?.mine ?? 'pending')

  const answer: Answering['answer'] = (next, previous) =>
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

  return (
    <AnsweringContext.Provider value={a && { attendance: a, mine, pending, answer }}>
      {children}
    </AnsweringContext.Provider>
  )
}

/** How many of one side are going. Never out of the club's size: core has no squad selection. */
export function GoingCount({ side, className }: { side: 'own' | 'opponent'; className?: string }) {
  const t = useTranslations('Home.next')
  const ctx = useContext(AnsweringContext)
  if (!ctx) return null
  const { attendance: a, mine } = ctx
  const count =
    side === 'opponent'
      ? a.opponentGoing
      : a.going + Number(mine === 'going') - Number(a.mine === 'going')
  return (
    <span data-going={side} className={className}>
      {t('goingCount', { count })}
    </span>
  )
}

/** The lower half of the next match: the venue, what the viewer still has to do, the buttons. */
export function AnswerPanel({
  venue,
  note,
  directions,
}: {
  venue: ReactNode
  note: string | null
  directions: string | null
}) {
  const t = useTranslations('Home.next')
  const ctx = useContext(AnsweringContext)
  const mine = ctx?.mine ?? 'pending'
  const canAnswer = ctx?.attendance.open === true
  const todo = canAnswer && mine === 'pending'
  // Not `disabled`: the button just pressed keeps the keyboard focus.
  const button = (state: 'going' | 'absent', label: string, className: string) => (
    <button
      type="button"
      aria-pressed={mine === state}
      aria-disabled={ctx?.pending || mine === state || undefined}
      onClick={() => {
        if (ctx && !ctx.pending && mine !== state) ctx.answer(state, mine)
      }}
      className={cn('btn', className)}
    >
      {label}
    </button>
  )

  return (
    <>
      {venue}

      {(todo || note) && (
        <p
          data-todo={todo || undefined}
          className={cn(
            'break-words px-3 py-2 text-[0.8125rem]',
            todo
              ? 'plate-warn font-semibold text-warning shadow-[inset_3px_0_0_hsl(var(--warning))]'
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
              mine === 'going' ? 'plate-ok text-success' : 'btn-primary',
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
