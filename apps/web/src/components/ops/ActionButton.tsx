'use client'

import type { ReactNode } from 'react'
import { Button, type ButtonProps } from '@/components/ui/button'
import { useAction } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'

/** A button that runs a bound server action and shows its result as a toast. */
export function ActionButton({
  action,
  children,
  confirm,
  ...props
}: {
  action: () => Promise<ActionResult>
  children: ReactNode
  /** Asked first (destructive actions). */
  confirm?: string
} & Omit<ButtonProps, 'onClick' | 'action'>) {
  const { pending, run } = useAction()
  return (
    <Button
      size="sm"
      variant="secondary"
      {...props}
      disabled={pending || props.disabled}
      onClick={() => {
        if (confirm && !window.confirm(confirm)) return
        run(action)
      }}
    >
      {children}
    </Button>
  )
}
