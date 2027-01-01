'use client'

import { useOptimistic, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { rsvpAction } from '@/app/[locale]/(main)/events/actions'
import { toast } from 'sonner'

type Status = 'yes' | 'no' | 'maybe'
const OPTIONS: readonly Status[] = ['yes', 'maybe', 'no']

/** The three answers. Until one is given, "yes" is the page's main action. */
export function RsvpButtons({ eventId, current }: { eventId: string; current: Status | null }) {
  const [pending, startTransition] = useTransition()
  const [optimistic, setOptimistic] = useOptimistic(current)
  const t = useTranslations('Events')
  // RSVP errors carry no values, so the Actions message is rendered directly (keeps this
  // page's client chunk small; see bundle-baseline.json).
  const tAction = useTranslations('Actions')
  return (
    <div className="rsvp" role="group" aria-label={t('rsvpGroup')}>
      {OPTIONS.map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={optimistic === value}
          disabled={pending}
          className={`btn ${value === 'yes' && !optimistic ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() =>
            startTransition(async () => {
              setOptimistic(value)
              const r = await rsvpAction(eventId, value)
              if (!r.success) toast.error(tAction(r.code))
            })
          }
        >
          {t(`rsvp.${value}`)}
        </button>
      ))}
    </div>
  )
}
