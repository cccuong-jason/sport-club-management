'use client'

import { useTranslations } from 'next-intl'
import { createContext, useContext, useOptimistic, useTransition, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { MatchAttendanceState } from '@scm/contract'
import { answerMatchAttendance } from '@/app/[locale]/(main)/matches/actions'
import { useActionMessage } from '@/hooks/use-action'
import { cn } from '@/lib/utils'
import { PlayerShirts } from '@/components/game/PlayerShirts'

/** The viewer's answer for a match and how many of their team are going (ADR 0056). */
export type Attendance = {
  clubId: string
  matchId: string
  mine: MatchAttendanceState
  /** Going in the viewer's team, the viewer included. */
  going: number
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

/**
 * The viewer's team as shirts: who is going, the places still open on this pitch, and the viewer's own once
 * they come. A pitch of unknown size shows only who is going, never "of the club's size". That the answer is
 * still missing shows on the button; screen readers hear it here.
 */
export function TeamShirts({ size }: { size: number | null }) {
  const t = useTranslations('Home')
  const ctx = useContext(AnsweringContext)
  if (!ctx) return null
  const { attendance: a, mine } = ctx
  const count = a.going + Number(mine === 'going') - Number(a.mine === 'going')
  const all = size === null ? t('hero.going', { count }) : t('hero.goingOf', { count, size })
  return (
    <p className="game-shirts-line">
      <PlayerShirts
        taken={count}
        capacity={size}
        mine={mine === 'going' ? 'in' : null}
        label={all}
      />
      <span data-going aria-hidden>
        {mine === 'going' ? t('hero.youAnd', { count: count - 1 }) : t('hero.going', { count })}
      </span>
      <span className="sr-only" data-answer={mine}>
        {t(mine === 'going' ? 'next.youGo' : mine === 'absent' ? 'next.absent' : 'next.pending')}
      </span>
    </p>
  )
}

/**
 * The buttons of the next match: going, directions, absent. The answer is the page's main action until it
 * is given; then the way there is.
 */
export function AnswerActions({
  directions,
  directionsIcon,
  confirmIcon,
}: {
  directions: string | null
  directionsIcon: ReactNode
  confirmIcon: ReactNode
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
      className={cn('btn', mine !== state && rest)}
    >
      {state === 'going' && confirmIcon}
      {label}
    </button>
  )
  return (
    <div className="next-actions">
      {canAnswer && button('going', mine === 'going' ? t('going') : t('confirm'), 'btn-primary')}
      {directions && (
        <a
          href={directions}
          target="_blank"
          rel="noreferrer"
          className={cn('btn', canAnswer && mine !== 'going' ? 'btn-secondary' : 'btn-primary')}
        >
          {directionsIcon}
          {t('directions')}
        </a>
      )}
      {canAnswer &&
        button('absent', mine === 'absent' ? t('absent') : t('decline'), 'btn-secondary')}
    </div>
  )
}
