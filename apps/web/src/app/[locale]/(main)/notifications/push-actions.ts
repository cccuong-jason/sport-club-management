'use server'

import {
  DomainError,
  findPushSubscription,
  pgRateLimiter,
  registerPushSubscription,
  sendTestPush,
  unregisterPushSubscription,
} from '@scm/core'
import { PushSubscriptionInput } from '@scm/contract'
import { getDb } from '@/lib/server/db'
import { getSession, requireSession } from '@/lib/server/session'
import { webPushConfig } from '@/lib/server/web-push'

/* Push to this browser (ADR 0030, 0088). `endpoint` is the browser's own address at its push service. */

/** One budget for the web and the API: the same scope, key and numbers as apps/api (`testBudget`). */
const TEST_BUDGET = { scope: 'push:test', limit: 5, windowMs: 10 * 60_000 }

const userOf = async () => ({ userId: (await requireSession()).userId })

/** Whether this browser is registered for the caller, and not for somebody who used it before. */
export async function isPushOn(endpoint: string): Promise<boolean> {
  const user = await userOf()
  return (await findPushSubscription(await getDb(), user, String(endpoint))) !== null
}

export async function turnPushOn(subscription: unknown): Promise<boolean> {
  const user = await userOf()
  const input = PushSubscriptionInput.safeParse(subscription)
  if (!input.success) return false
  await registerPushSubscription(await getDb(), user, input.data)
  return true
}

/** Nothing, and no redirect, for somebody whose session is over: a sign-out calls this too. */
export async function turnPushOff(endpoint: string): Promise<void> {
  const session = await getSession()
  if (!session) return
  const [user, db] = [{ userId: session.userId }, await getDb()]
  const id = await findPushSubscription(db, user, String(endpoint))
  if (!id) return
  await unregisterPushSubscription(db, user, id).catch((e: unknown) => {
    // Gone already, from another tab.
    if (!(e instanceof DomainError && e.code === 'not_found')) throw e
  })
}

/** `gone`: the push service knows none of the caller's browsers any more. `wait`: too many tests. */
export type PushTest = 'sent' | 'gone' | 'wait' | 'failed'

export async function testPush(): Promise<PushTest> {
  const [user, db] = [await userOf(), await getDb()]
  const { allowed } = await pgRateLimiter(db, TEST_BUDGET).take(`user:${user.userId}`, Date.now())
  if (!allowed) return 'wait'
  try {
    const { devices, delivered, removed } = await sendTestPush(db, user, webPushConfig())
    return delivered > 0 ? 'sent' : removed === devices ? 'gone' : 'failed'
  } catch (e) {
    if (e instanceof DomainError) return 'gone'
    console.error('[push] the test was not sent', e instanceof Error ? e.name : typeof e)
    return 'failed'
  }
}
