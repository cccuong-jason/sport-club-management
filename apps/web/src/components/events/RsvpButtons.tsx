'use client'

import { useOptimistic, useTransition } from 'react'
import { Check, HelpCircle, X } from 'lucide-react'
import { toast } from 'sonner'
import { rsvpAction } from '@/app/[locale]/(main)/events/actions'
import { Button } from '@/components/ui/button'

type Status = 'yes' | 'no' | 'maybe'
const OPTIONS: Array<{ value: Status; label: string; icon: typeof Check }> = [
  { value: 'yes', label: 'Tham gia', icon: Check },
  { value: 'maybe', label: 'Chưa chắc', icon: HelpCircle },
  { value: 'no', label: 'Vắng', icon: X },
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
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Phản hồi tham gia">
      {OPTIONS.map(({ value, label, icon: Icon }) => (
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
              if (!r.success) toast.error(r.message)
            })
          }
        >
          <Icon className="mr-1 h-4 w-4" aria-hidden /> {label}
        </Button>
      ))}
    </div>
  )
}
