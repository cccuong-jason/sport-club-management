import type { ClubBlock } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { withClub, type Database } from '../../db/client'
import type { ClubContext } from '../../domain/context'
import { assertId, notFound, requireAdmin } from '../../repositories/guards'
import { rowsOf } from '../../venue-truth/repository/tx'
import { DiscoveryError } from '../domain/errors'
import { toDate } from './tx'

type BlockRow = { blocked_club_id: string; name: string | null; created_at: Date | string }

const toBlock = (r: BlockRow): ClubBlock => ({
  blockedClubId: r.blocked_club_id,
  blockedClubName: r.name,
  createdAt: toDate(r.created_at)!.toISOString(),
})

/** Clubs this club blocked (admins). Never lists clubs that blocked this one. */
export async function listClubBlocks(db: Database, ctx: ClubContext): Promise<ClubBlock[]> {
  requireAdmin(ctx)
  return withClub(db, ctx, async (tx) =>
    rowsOf<BlockRow>(
      await tx.execute(sql`
        select b.blocked_club_id, c.name, b.created_at
        from club_blocks b left join clubs c on c.id = b.blocked_club_id
        where b.club_id = ${ctx.clubId}
        order by b.created_at desc, b.blocked_club_id`),
    ).map(toBlock),
  )
}

/**
 * Blocks a club (admins): from then on neither club sees the other's open posts or
 * profile in discovery. Idempotent: blocking twice keeps the first block. The target
 * must be a club the caller can see (public, or one the user belongs to).
 */
export async function blockClub(
  db: Database,
  ctx: ClubContext,
  blockedClubId: string,
): Promise<ClubBlock> {
  requireAdmin(ctx)
  const target = assertId(blockedClubId, 'Club')
  if (target === ctx.clubId)
    throw new DiscoveryError('cannot_block_self', 'A club cannot block itself')
  return withClub(db, ctx, async (tx) => {
    const [club] = rowsOf<{ id: string }>(
      await tx.execute(sql`select id from clubs where id = ${target}`),
    )
    if (!club) throw notFound('Club')
    await tx.execute(sql`
      insert into club_blocks (club_id, blocked_club_id, created_by)
      values (${ctx.clubId}, ${target}, ${ctx.userId})
      on conflict (club_id, blocked_club_id) do nothing`)
    const [row] = rowsOf<BlockRow>(
      await tx.execute(sql`
        select b.blocked_club_id, c.name, b.created_at
        from club_blocks b left join clubs c on c.id = b.blocked_club_id
        where b.club_id = ${ctx.clubId} and b.blocked_club_id = ${target}`),
    )
    return toBlock(row!)
  })
}

/** Removes a block (admins). Idempotent; returns whether a block was removed. */
export async function unblockClub(
  db: Database,
  ctx: ClubContext,
  blockedClubId: string,
): Promise<boolean> {
  requireAdmin(ctx)
  const target = assertId(blockedClubId, 'Club')
  return withClub(db, ctx, async (tx) => {
    const r = rowsOf(
      await tx.execute(sql`
        delete from club_blocks where club_id = ${ctx.clubId} and blocked_club_id = ${target}
        returning blocked_club_id`),
    )
    return r.length > 0
  })
}
