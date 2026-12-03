'use server'

import { revalidatePath } from 'next/cache'
import {
  DomainError,
  confirmMatchPayment,
  parseVnd,
  rejectMatchPayment,
  reportMatchPayment,
} from '@scm/core'
import { clubAction, str } from '@/lib/server/action'

/** The member reports their own payment; it stays pending until an admin confirms. */
export async function markPaid(matchId: string, formData: FormData) {
  const r = await clubAction(
    (db, ctx) => {
      const amount = parseVnd(str(formData, 'amount'))
      if (amount === null) throw new DomainError('validation_failed', 'amount')
      return reportMatchPayment(db, ctx, matchId, {
        amount,
        reference: str(formData, 'reference') || null,
      })
    },
    {
      success: 'matchPaymentsReported',
      validation_failed: 'matchPaymentsAmountInvalid',
      conflict: 'matchPaymentsAlreadyConfirmed',
    },
  )
  revalidatePath(`/match-payments/${matchId}`)
  return r
}

/** Status and ledger entry change together, in one transaction. */
export async function confirmPayment(matchId: string, paymentId: string) {
  const r = await clubAction((db, ctx) => confirmMatchPayment(db, ctx, paymentId), {
    success: 'matchPaymentsConfirmed',
    conflict: 'matchPaymentsAlreadyHandled',
  })
  revalidatePath(`/match-payments/${matchId}`)
  revalidatePath('/funds')
  return r
}

export async function rejectPayment(matchId: string, paymentId: string, note: string) {
  const r = await clubAction((db, ctx) => rejectMatchPayment(db, ctx, paymentId, note), {
    success: 'matchPaymentsRejected',
  })
  revalidatePath(`/match-payments/${matchId}`)
  return r
}
