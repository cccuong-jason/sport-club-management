'use client'

import { useOptimistic, useTransition } from 'react'
import { Check, HelpCircle, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { rsvpAction } from '@/app/[locale]/(main)/events/actions'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

type Status = 'yes' | 'no' | 'maybe'
const OPTIONS: Array<{ value: Status; icon: typeof Check }> = [
  { value: 'yes', icon: Check },
  { value: 'maybe', icon: HelpCircle },
  { value: 'no', icon: X },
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
      {OPTIONS.map(({ value, icon: Icon }) => (
        <Button
          key={value}
          type="button"
          variant={optimistic === value ? 'default' : 'outline'}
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
          <Icon className="mr-1 h-4 w-4" aria-hidden /> {t(`rsvp.${value}`)}
        </Button>
      ))}
    </div>
  )
}
