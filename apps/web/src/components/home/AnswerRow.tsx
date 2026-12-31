'use client'

import { useTranslations } from 'next-intl'
import { answerMatchAttendance } from '@/app/[locale]/(main)/matches/actions'
import { useAction } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'

/** Going or not, for a match that is not the hero's: the answer is the action. */
export function AnswerRow({
  clubId,
  matchId,
  title,
}: {
  clubId: string
  matchId: string
  /** The match in words, so the buttons are told apart by screen readers. */
  title: string
}) {
  const t = useTranslations('Home.needs')
  const router = useRouter()
  const { run, pending } = useAction()
  const button = (state: 'going' | 'absent', look: string) => (
    <button
      type="button"
      aria-disabled={pending || undefined}
      onClick={() => {
        if (!pending)
          run(
            () => answerMatchAttendance(clubId, matchId, state),
            () => router.refresh(),
          )
      }}
      className={`btn btn-small ${look}`}
    >
      {t(state)}
      <span className="sr-only">: {title}</span>
    </button>
  )
  return (
    <span className="needs-answer">
      {button('going', 'btn-secondary')}
      {button('absent', 'btn-secondary')}
    </span>
  )
}
