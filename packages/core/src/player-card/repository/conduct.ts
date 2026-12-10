import {
  ConductReportInput,
  ConductResolutionInput,
  type ConductReportView,
  type ConductResolution,
} from '@scm/contract'
import { and, asc, eq } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { matchRosterEntries, matchRosters, playerConductReports } from '../../db/player-card-schema'
import { DomainError, type ClubContext } from '../../domain/context'
import { withClubSystem, withMatchClub } from '../../matches/repository/tx'
import { assertId, notFound, requireAdmin } from '../../repositories/guards'
import { PlayerCardError } from '../domain/errors'
import { DAY_MS, PLAYER_CARD_RULES, type PlayerCardRules } from '../domain/rules'
import { loadClubMatch } from './rosters'
import { enqueueStats } from './stats'
import { withPlayerStats } from './tx'

/*
 * Fair-play reports against players (ADR 0039 section 2): filed by the opposing club against
 * a confirmed participant, with a reason code; upheld when the player's own club accepts it
 * or an operator upholds it; only an operator rejects. Nothing is upheld by silence.
 */

type ReportRow = typeof playerConductReports.$inferSelect

async function viewOf(tx: Tx, r: ReportRow, clubId: string): Promise<ConductReportView> {
  const [entry] = await tx
    .select({ displayName: matchRosterEntries.displayName })
    .from(matchRosterEntries)
    .where(eq(matchRosterEntries.id, r.rosterEntryId))
  return {
    id: r.id,
    matchId: r.matchId,
    entryId: r.rosterEntryId,
    displayName: entry?.displayName ?? null,
    reason: r.reason,
    status: r.status,
    byUs: r.reporterClubId === clubId,
    resolvedBy: r.resolvedBy,
    filedAt: r.filedAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
  }
}

/** Reports of a match, filed by or against the club. */
export async function listConductReports(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
): Promise<ConductReportView[]> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    await loadClubMatch(tx, ctx.clubId, id, now, false)
    const rows = await tx
      .select()
      .from(playerConductReports)
      .where(eq(playerConductReports.matchId, id))
      .orderBy(asc(playerConductReports.id))
    return Promise.all(rows.map((r) => viewOf(tx, r, ctx.clubId)))
  })
}

/** Reports an opposing participant (club admin, within the report window). */
export async function fileConductReport(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<ConductReportView> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = ConductReportInput.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { match } = await loadClubMatch(tx, ctx.clubId, id, now, false)
    const [entry] = await tx
      .select()
      .from(matchRosterEntries)
      .where(and(eq(matchRosterEntries.id, input.entryId), eq(matchRosterEntries.matchId, id)))
    if (!entry) throw notFound('Roster entry')
    if (entry.clubId === ctx.clubId) throw new PlayerCardError('cannot_report_own_player')
    const [roster] = await tx
      .select({ status: matchRosters.status })
      .from(matchRosters)
      .where(and(eq(matchRosters.matchId, id), eq(matchRosters.side, entry.side)))
    if (match.status !== 'played' || roster?.status !== 'confirmed')
      throw new PlayerCardError('rosters_not_confirmed')
    if (entry.attendance !== 'played') throw new PlayerCardError('not_a_confirmed_participant')
    if (now.getTime() > match.endsAt.getTime() + rules.conduct.reportWindowDays * DAY_MS)
      throw new PlayerCardError('report_window_closed')
    const [row] = await tx
      .insert(playerConductReports)
      .values({
        matchId: id,
        hostClubId: match.clubId,
        guestClubId: match.guestClubId!,
        reporterClubId: ctx.clubId,
        reportedClubId: entry.clubId,
        rosterEntryId: entry.id,
        reportedUserId: entry.userId,
        reason: input.reason,
        status: 'open',
        filedBy: ctx.userId,
        filedAt: now,
      })
      .onConflictDoNothing()
      .returning()
    if (!row) throw new PlayerCardError('already_reported')
    return viewOf(tx, row, ctx.clubId)
  })
}

async function resolve(
  tx: Tx,
  report: ReportRow,
  decision: ConductResolution,
  by: { kind: 'club'; clubId: string } | { kind: 'operator'; id: string },
  now: Date,
): Promise<ReportRow> {
  if (report.status !== 'open') throw new PlayerCardError('report_not_open')
  const [row] = await tx
    .update(playerConductReports)
    .set({
      status: decision,
      resolvedBy: by.kind,
      resolverId: by.kind === 'club' ? by.clubId : by.id,
      resolvedAt: now,
    })
    .where(eq(playerConductReports.id, report.id))
    .returning()
  if (decision === 'upheld' && report.reportedUserId)
    await enqueueStats(tx, 'player', [report.reportedUserId])
  return row!
}

/** The reported player's club accepts a report: it is upheld. */
export async function acceptConductReport(
  db: Database,
  ctx: ClubContext,
  reportId: string,
  now: Date = new Date(),
): Promise<ConductReportView> {
  requireAdmin(ctx)
  const id = assertId(reportId, 'Report')
  return withMatchClub(db, ctx, async (tx) => {
    const [report] = await tx
      .select()
      .from(playerConductReports)
      .where(eq(playerConductReports.id, id))
      .for('update')
    if (!report) throw notFound('Report')
    if (report.reportedClubId !== ctx.clubId) throw new PlayerCardError('not_reported_club')
    const row = await resolve(tx, report, 'upheld', { kind: 'club', clubId: ctx.clubId }, now)
    return viewOf(tx, row, ctx.clubId)
  })
}

/**
 * An operator upholds or rejects a report (internal operator token). The report is found
 * through the stats role, then changed in its host club's context.
 */
export async function operatorResolveConductReport(
  db: Database,
  operator: { kind: 'operator'; id: string },
  reportId: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ id: string; status: ConductResolution }> {
  if (operator.kind !== 'operator') throw new DomainError('forbidden', 'Operator role required')
  const id = assertId(reportId, 'Report')
  const input = ConductResolutionInput.parse(raw)
  const [found] = await withPlayerStats(db, (tx) =>
    tx
      .select({ hostClubId: playerConductReports.hostClubId })
      .from(playerConductReports)
      .where(eq(playerConductReports.id, id)),
  )
  if (!found) throw notFound('Report')
  return withClubSystem(db, found.hostClubId, async (tx) => {
    const [report] = await tx
      .select()
      .from(playerConductReports)
      .where(eq(playerConductReports.id, id))
      .for('update')
    if (!report) throw notFound('Report')
    const row = await resolve(
      tx,
      report,
      input.decision,
      { kind: 'operator', id: operator.id },
      now,
    )
    return { id: row.id, status: input.decision }
  })
}
