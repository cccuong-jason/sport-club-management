'use client'

import { useOptimistic, useTransition } from 'react'
import { Icon, type IconId } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import { rsvpAction } from '@/app/[locale]/(main)/events/actions'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

type Status = 'yes' | 'no' | 'maybe'
const OPTIONS: Array<{ value: Status; icon: IconId }> = [
  { value: 'yes', icon: 'check' },
  { value: 'maybe', icon: 'help' },
  { value: 'no', icon: 'close' },
]

export function RsvpButtons({
  eventId,
  current,
  open,
}: {
  eventId: string
  current: Status | null
  open: boolean
}) {
  const [pending, startTransition] = useTransition()
  const [optimistic, setOptimistic] = useOptimistic(current)
  const t = useTranslations('Events')
  // RSVP errors carry no values, so the Actions message is rendered directly (keeps this
  // page's client chunk small; see bundle-baseline.json).
  const tAction = useTranslations('Actions')
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label={t('rsvpGroup')}>
      {OPTIONS.map(({ value, icon }) => (
        <Button
          key={value}
          type="button"
          variant={optimistic === value ? 'default' : 'secondary'}
          aria-pressed={optimistic === value}
          disabled={!open || pending}
          className="h-12"
          onClick={() =>
            startTransition(async () => {
              setOptimistic(value)
              const r = await rsvpAction(eventId, value)
              if (!r.success) toast.error(tAction(r.code))
            })
          }
        >
          <Icon name={icon} className="mr-1 h-4 w-4" /> {t(`rsvp.${value}`)}
        </Button>
      ))}
    </div>
  )
}
