import { parseDomainEventParams, type DomainEventInput } from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { domainEvents } from '../../db/outbox-schema'
import { uuidv7 } from '../domain/ids'

/**
 * Writes a domain event to the outbox in the caller's transaction, so the
 * event exists if and only if the state change commits. A replay with the
 * same dedupe key is dropped. Without an explicit actor, the transaction's
 * user (app.user_id) is recorded, so they are not notified about their own action.
 *
 * Runs as whatever role the caller's transaction has: scm_app (its club must
 * be in the audience), scm_venue_writer (venue events) or scm_notifier.
 * Returns the id the event got, or would have got if it was a replay.
 */
export async function publishEvent(tx: Tx, event: DomainEventInput): Promise<string> {
  const params = parseDomainEventParams(event.code, event.params)
  const id = uuidv7(event.occurredAt.getTime())
  await tx
    .insert(domainEvents)
    .values({
      id,
      code: event.code,
      params: params as Record<string, unknown>,
      audienceClubIds: [...new Set(event.audienceClubIds)],
      subjectType: event.subject.type,
      subjectId: event.subject.id,
      dedupeKey: event.dedupeKey,
      actorUserId:
        event.actorUserId === undefined
          ? sql`nullif(current_setting('app.user_id', true), '')::uuid`
          : event.actorUserId,
      occurredAt: event.occurredAt,
    })
    .onConflictDoNothing()
  return id
}
