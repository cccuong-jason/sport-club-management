'use client'

import { useTranslations } from 'next-intl'
import { useCallback, useTransition } from 'react'
import { toast } from 'sonner'
import type { ActionResult } from '@/lib/action-result'
import { messageValues } from '@/lib/message-values'

/** Turns an action result's code into a sentence in the reader's locale. */
export function useActionMessage() {
  const t = useTranslations('Actions')
  return useCallback(
    (r: Pick<ActionResult, 'code' | 'values'>) => t(r.code, messageValues(r.values)),
    [t],
  )
}

/** Shows an action result as a toast. */
export function useActionToast() {
  const message = useActionMessage()
  return useCallback(
    (r: ActionResult | undefined | null) => {
      if (!r) return
      if (r.success) toast.success(message(r))
      else toast.error(message(r))
    },
    [message],
  )
}

/** Runs a server action in a transition and shows its result as a toast. */
export function useAction() {
  const [pending, start] = useTransition()
  const show = useActionToast()
  const run = (fn: () => Promise<ActionResult>, onSuccess?: () => void) =>
    start(async () => {
      const r = await fn()
      show(r)
      if (r.success) onSuccess?.()
    })
  return { pending, run }
}
