'use client'

import { useTranslations } from 'next-intl'
import { confirmPlaceAction } from '@/app/[locale]/(main)/games/actions'
import { answerMatchAttendance } from '@/app/[locale]/(main)/matches/actions'
import { useAction } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import type { ActionResult } from '@/lib/action-result'

type Props = {
  /** The game in words, so the buttons are told apart by screen readers. */
  title: string
} & (
  | { kind: 'match'; clubId: string; matchId: string }
  /** A place kept for the viewer: one button takes it. */
  | { kind: 'place'; gameId: string }
)

/** The answer to what waits, right in its row: going or not for a match, yes to a kept place. */
export function AnswerRow(props: Props) {
  const t = useTranslations('Home.needs')
  const tParts = useTranslations('GameParts')
  const router = useRouter()
  const { run, pending } = useAction()
  const button = (label: string, act: () => Promise<ActionResult>) => (
    <button
      type="button"
      aria-disabled={pending || undefined}
      onClick={() => {
        if (!pending) run(act, () => router.refresh())
      }}
      className="btn btn-small btn-secondary"
    >
      {label}
      <span className="sr-only">: {props.title}</span>
    </button>
  )
  if (props.kind === 'place')
    return button(tParts('confirm'), () => confirmPlaceAction(props.gameId))
  const { clubId, matchId } = props
  return (
    <span className="needs-answer">
      {button(t('going'), () => answerMatchAttendance(clubId, matchId, 'going'))}
      {button(t('absent'), () => answerMatchAttendance(clubId, matchId, 'absent'))}
    </span>
  )
}
