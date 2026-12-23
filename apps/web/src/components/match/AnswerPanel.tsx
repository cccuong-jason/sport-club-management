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

/** What the viewer still has to do, and what the organiser asks of both teams. */
export function PendingLine({ note }: { note: string | null }) {
  const t = useTranslations('Home.next')
  const ctx = useContext(AnsweringContext)
  const todo = ctx?.attendance.open === true && ctx.mine === 'pending'
  if (!todo && !note) return null
  return (
    <p className="hero-line break-words">
      {todo && (
        <b className="font-semibold" data-todo>
          {t('pending')}.
        </b>
      )}{' '}
      {note && <span data-organiser-note>{note}</span>}
    </p>
  )
}

/** The buttons under the next match: going, directions, absent. */
export function AnswerActions({
  directions,
  directionsIcon,
}: {
  directions: string | null
  directionsIcon: ReactNode
}) {
  const t = useTranslations('Home.next')
  const ctx = useContext(AnsweringContext)
  const mine = ctx?.mine ?? 'pending'
  const canAnswer = ctx?.attendance.open === true
  if (!canAnswer && !directions) return null
  // Not `disabled`: the button just pressed keeps the keyboard focus.
  const button = (state: 'going' | 'absent', label: string, rest: string) => (
    <button
      type="button"
      aria-pressed={mine === state}
      aria-disabled={ctx?.pending || mine === state || undefined}
      onClick={() => {
        if (ctx && !ctx.pending && mine !== state) ctx.answer(state, mine)
      }}
      className={cn('btn', mine === state ? 'btn-on' : rest)}
    >
      {label}
    </button>
  )
  return (
    <div className="hero-actions">
      {canAnswer && button('going', mine === 'going' ? t('going') : t('confirm'), 'btn-light')}
      {directions && (
        <a href={directions} target="_blank" rel="noreferrer" className="btn btn-scrim">
          {directionsIcon}
          {t('directions')}
        </a>
      )}
      {canAnswer && button('absent', mine === 'absent' ? t('absent') : t('decline'), 'btn-scrim')}
    </div>
  )
}
