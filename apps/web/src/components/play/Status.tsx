import type { ReactNode } from 'react'
import { Icon, type IconId } from '@/components/icons/Icon'

/** What a state means for the player: agreed, waiting for somebody, something to do or to pay, over. */
export type StatusTone = 'ok' | 'wait' | 'todo' | 'off'

const ICON: Record<StatusTone, IconId> = {
  ok: 'check',
  wait: 'wait',
  todo: 'warning',
  off: 'close',
}

/** One icon and words in the colour of the state: no plate and no chip. `icon="wallet"` for money. */
export function Status({
  tone,
  icon = ICON[tone],
  children,
}: {
  tone: StatusTone
  icon?: IconId
  children: ReactNode
}) {
  return (
    <span className="status" data-tone={tone}>
      <Icon name={icon} upright />
      <span>{children}</span>
    </span>
  )
}
