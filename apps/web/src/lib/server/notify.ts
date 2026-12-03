import 'server-only'
import { notify as notifyRepo, notifyInTx as notifyInTxRepo } from '@scm/core'
import type { ClubContext, Database } from '@scm/core'
import type { NotificationKey } from '@/lib/action-result'

type CoreInput = Parameters<typeof notifyInTxRepo>[2]
type Tx = Parameters<typeof notifyInTxRepo>[0]

/** Core's notify input with a key that must exist under `Notifications.messages`. */
export type NotifyInput = Omit<CoreInput, 'messageKey'> & { messageKey: NotificationKey }

/**
 * Notifications store a message key and values, never text: each reader sees
 * them in their own locale (NotificationCenter renders them).
 */
export function notify(db: Database, ctx: ClubContext, input: NotifyInput) {
  return notifyRepo(db, ctx, input)
}

export function notifyInTx(tx: Tx, clubId: string, input: NotifyInput) {
  return notifyInTxRepo(tx, clubId, input)
}
