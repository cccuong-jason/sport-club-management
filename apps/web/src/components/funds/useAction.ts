'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'

type Result = { success: boolean; message: string }

/** Runs a server action and shows its message as a toast. */
export function useAction() {
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<Result>, onSuccess?: () => void) =>
    start(async () => {
      const r = await fn()
      if (r.success) {
        toast.success(r.message)
        onSuccess?.()
      } else toast.error(r.message)
    })
  return { pending, run }
}
