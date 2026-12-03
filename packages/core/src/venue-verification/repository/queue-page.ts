import type {
  InquiryChannel,
  InquiryStatus,
  VerifyQueuePage,
  VerifyQueueQuery,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { listVerificationTasks } from '../../venue-truth/repository/queue'
import { rowsOf } from '../../venue-truth/repository/tx'
import { iso } from './shared'
import { withVerificationWriter, type VerificationActor } from './tx'

type SignalRow = {
  venue_id: string
  status: string
  confidence: number
  demand_weight: number
  last_verified_at: string | Date | null
  phone_unreachable_count: number
  conflicts: number
  has_phone: boolean
  has_zalo: boolean
  open_reports: number
  pending_claims: number
  inquiry_id: string | null
  inquiry_status: string | null
  inquiry_channel: string | null
  inquiry_attempt: number | null
}

/**
 * Verify queue page data (operator): the highest-priority open or claimed tasks with the
 * venue signals an operator needs to pick a channel, plus counters of what waits for
 * review. One query for the counters, one for the tasks, one for the signals of the
 * listed venues.
 */
export async function getVerifyQueuePage(
  db: Database,
  actor: VerificationActor,
  q: Partial<VerifyQueueQuery> = {},
): Promise<VerifyQueuePage> {
  const limit = q.limit ?? 50
  const [open, claimed] = await Promise.all([
    listVerificationTasks(db, { kind: 'operator', id: actor.id }, { status: 'open', limit }),
    listVerificationTasks(db, { kind: 'operator', id: actor.id }, { status: 'claimed', limit }),
  ])
  const tasks = [...open, ...claimed]
    .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt))
    .slice(0, limit)
  return withVerificationWriter(db, actor, async (tx) => {
    const [counts] = rowsOf<{
      tasks_open: number
      awaiting: number
      replies: number
      claims: number
      reports: number
    }>(
      await tx.execute(sql`
        select
          (select count(*)::int from verification_tasks where status = 'open') as tasks_open,
          (select count(*)::int from venue_inquiries where status = 'sent') as awaiting,
          (select count(*)::int from venue_inquiries where status = 'replied') as replies,
          (select count(*)::int from venue_claims where status = 'under_review') as claims,
          (select count(*)::int from venue_reports where status = 'pending_review') as reports`),
    )
    const venueIds = [...new Set(tasks.map((t) => t.venueId))]
    const signals = new Map<string, SignalRow>()
    if (venueIds.length > 0) {
      const rows = rowsOf<SignalRow>(
        await tx.execute(sql`
          select v.id as venue_id, v.status, v.confidence, v.demand_weight, v.last_verified_at,
            v.phone_unreachable_count,
            (select count(*)::int from venue_facts f where f.venue_id = v.id and f.conflicting) as conflicts,
            exists (select 1 from venue_facts f where f.venue_id = v.id and f.field = 'phone') as has_phone,
            exists (select 1 from venue_facts f where f.venue_id = v.id and f.field = 'zalo') as has_zalo,
            (select count(*)::int from venue_reports r
              where r.venue_id = v.id and r.outcome is null and r.status <> 'dismissed') as open_reports,
            (select count(*)::int from venue_claims c
              where c.venue_id = v.id and c.status in ('pending_code', 'under_review')) as pending_claims,
            q.id as inquiry_id, q.status as inquiry_status, q.channel as inquiry_channel, q.attempt as inquiry_attempt
          from venues v
          left join lateral (
            select id, status, channel, attempt from venue_inquiries
            where venue_id = v.id and status in ('draft', 'sent', 'replied')
            order by created_at desc limit 1) q on true
          where v.id in (${sql.join(
            venueIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`),
      )
      for (const r of rows) signals.set(r.venue_id, r)
    }
    return {
      counts: {
        tasksOpen: Number(counts!.tasks_open),
        inquiriesAwaitingReply: Number(counts!.awaiting),
        repliesToReview: Number(counts!.replies),
        claimsUnderReview: Number(counts!.claims),
        reportsPendingReview: Number(counts!.reports),
      },
      // Every task's venue is in `signals` (verification_tasks.venue_id references venues).
      items: tasks.flatMap((task) => {
        const s = signals.get(task.venueId)!
        return [
          {
            task,
            venue: {
              status: s.status as VerifyQueuePage['items'][number]['venue']['status'],
              confidence: Number(s.confidence),
              demandWeight: Number(s.demand_weight),
              lastVerifiedAt: iso(s.last_verified_at),
              conflictingFacts: Number(s.conflicts),
              hasPhone: Boolean(s.has_phone),
              hasZalo: Boolean(s.has_zalo),
              phoneUnreachableCount: Number(s.phone_unreachable_count),
            },
            activeInquiry: s.inquiry_id
              ? {
                  id: s.inquiry_id,
                  status: s.inquiry_status as InquiryStatus,
                  channel: s.inquiry_channel as InquiryChannel,
                  attempt: Number(s.inquiry_attempt),
                }
              : null,
            openReports: Number(s.open_reports),
            pendingClaims: Number(s.pending_claims),
          },
        ]
      }),
    }
  })
}
