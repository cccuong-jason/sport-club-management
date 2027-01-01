'use client'

import { useTranslations } from 'next-intl'
import { rsvpAction } from '@/app/[locale]/(main)/events/actions'
import { confirmPlaceAction } from '@/app/[locale]/(main)/games/actions'
import { answerMatchAttendance } from '@/app/[locale]/(main)/matches/actions'
import { useAction } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import { cn } from '@/lib/utils'

type Props = { title: string; main: boolean; id: string } & (
  { kind: 'match'; clubId: string } | { kind: 'event' } | { kind: 'place' }
)

/** Coming or not, on the schedule: the answer is the action, and the game's tone moves on. */
export function ScheduleAnswer(props: Props) {
  const t = useTranslations('Games.answer')
  const tParts = useTranslations('GameParts')
  const router = useRouter()
  const { run, pending } = useAction()
  const give = (yes: boolean) => {
    if (props.kind === 'match')
      return answerMatchAttendance(props.clubId, props.id, yes ? 'going' : 'absent')
    if (props.kind === 'event') return rsvpAction(props.id, yes ? 'yes' : 'no')
    return confirmPlaceAction(props.id)
  }
  const button = (yes: boolean, label: string, look: string) => (
    <button
      type="button"
      aria-disabled={pending || undefined}
      onClick={() => {
        if (!pending)
          run(
            () => give(yes),
            () => router.refresh(),
          )
      }}
      className={cn('btn', look, !props.main && 'btn-small')}
    >
      {label}
      <span className="sr-only">: {props.title}</span>
    </button>
  )
  const offer = props.kind === 'place'
  return (
    <>
      {button(
        true,
        offer ? tParts('confirm') : t('yes'),
        props.main ? 'btn-primary' : 'btn-secondary',
      )}
      {/* Giving back an offer may count as a late leave: its page says so first. */}
      {!offer && button(false, t('no'), 'btn-secondary')}
    </>
  )
}
