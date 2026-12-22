import type { HostReliability } from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import type { Tx } from '../db/client'
import { rowsOf } from '../venue-truth/repository/tx'
import {
  EMPTY_HOST_RECORD,
  HOST_LATE_CANCEL_HOURS,
  hostReliability,
  type HostRecord,
} from './domain'

/*
 * Host records counted from history on read (ADR 0057); nothing is stored. RLS hides a club's
 * finished matches (and unlisted games) from everyone else, so the count runs as
 * scm_host_stats: a read-only role that sees statuses and times, never names, places or money.
 * Only the counts leave this file.
 */

const LATE = sql.raw(`interval '${HOST_LATE_CANCEL_HOURS} hours'`)

type Row = {
  id: string
  kept: number | string
  cancelled: number | string
  late: number | string
  no_shows: number | string
}

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

/**
 * Runs one count as scm_host_stats inside a caller's scm_app transaction, then switches back.
 * A failing query aborts the transaction, so the role cannot leak into later statements.
 */
async function countAsHostStats(
  tx: Tx,
  ids: readonly string[],
  query: SQL,
): Promise<Map<string, HostRecord>> {
  await tx.execute(sql`set local role scm_host_stats`)
  const rows = rowsOf<Row>(await tx.execute(query))
  await tx.execute(sql`set local role scm_app`)
  const out = new Map(ids.map((id) => [id, EMPTY_HOST_RECORD]))
  for (const r of rows) {
    out.set(r.id, {
      kept: Number(r.kept),
      cancelled: Number(r.cancelled),
      lateCancelled: Number(r.late),
      noShows: Number(r.no_shows),
    })
  }
  return out
}

/**
 * Clubs as hosts of match posts. Counts matches a guest had accepted: played or guest no-show
 * (kept), cancelled by the host, host no-show. A cancellation or no-show the guest excused
 * (accepted weather or venue-closed waiver, ADR 0026) is left out, as in ADR 0023; so are
 * matches the guest cancelled, that expired or that an operator voided.
 */
export async function clubHostRecords(
  tx: Tx,
  clubIds: readonly string[],
): Promise<Map<string, HostRecord>> {
  const ids = [...new Set(clubIds)]
  if (ids.length === 0) return new Map()
  return countAsHostStats(
    tx,
    ids,
    sql`
      select m.club_id as id,
        count(*) filter (where m.status in ('played', 'no_show_guest')) as kept,
        count(*) filter (where m.status = 'cancelled_by_host') as cancelled,
        count(*) filter (where m.status = 'cancelled_by_host'
          and m.closed_at > m.starts_at - ${LATE}) as late,
        count(*) filter (where m.status = 'no_show_host') as no_shows
      from match_posts m
      where m.club_id in (${idList(ids)}) and m.guest_club_id is not null
        and (m.status in ('played', 'no_show_guest')
          or (m.status in ('cancelled_by_host', 'no_show_host') and not exists (
            select 1 from settlement_waivers w where w.match_id = m.id
              and w.status = 'accepted' and w.reason <> 'mutual_agreement')))
      group by m.club_id`,
  )
}

/**
 * People as organisers of games. Counts games someone else had a place in: played, or cancelled
 * by the organiser. Players the organiser removed after confirming them still count for a
 * cancelled game, so emptying the line-up first does not hide the cancellation.
 */
export async function organiserHostRecords(
  tx: Tx,
  userIds: readonly string[],
): Promise<Map<string, HostRecord>> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return new Map()
  return countAsHostStats(
    tx,
    ids,
    sql`
      select g.organiser_id as id,
        count(*) filter (where g.status = 'played') as kept,
        count(*) filter (where g.status = 'cancelled') as cancelled,
        count(*) filter (where g.status = 'cancelled'
          and g.cancelled_at > g.starts_at - ${LATE}) as late,
        0 as no_shows
      from games g
      where g.organiser_id in (${idList(ids)}) and g.status in ('played', 'cancelled')
        and exists (select 1 from game_places p
          where p.game_id = g.id and not p.is_organiser
            and (p.state in ('confirmed', 'no_show')
              or (g.status = 'cancelled' and (p.state = 'offered'
                or (p.state = 'removed' and p.confirmed_at is not null)))))
      group by g.organiser_id`,
  )
}

const compact = (records: Map<string, HostRecord>): Map<string, HostReliability> =>
  new Map([...records].map(([id, r]) => [id, hostReliability(r)]))

export const clubHostReliability = async (tx: Tx, clubIds: readonly string[]) =>
  compact(await clubHostRecords(tx, clubIds))

export const organiserHostReliability = async (tx: Tx, userIds: readonly string[]) =>
  compact(await organiserHostRecords(tx, userIds))
