import 'server-only'
import {
  DomainError,
  getMatchAttendance,
  getTeamReputation,
  listClubMatches,
  listMembers,
  type ClubContext,
} from '@scm/core'
import type { TeamMember } from '@/components/team/types'
import { getDb } from './db'
import { ownPositionLabel } from './position-label'
import { fileUrl } from './storage'

export type TeamNextMatch = {
  id: string
  sport: string
  startsAt: Date
  opponent: string | null
  venue: string | null
  /** How many of this club are going; null until the match has an attendance list. */
  going: number | null
  /** The viewer's own answer; null when there is no list or they are not on it. */
  mine: TeamMember['attendance']
}

/**
 * The active club's page: its people and who of them is going to the next agreed match (ADR
 * 0056). Who is absent or has not answered is only ever told about the viewer. A number core
 * cannot give is null.
 */
export async function loadTeamPage(ctx: ClubContext) {
  const db = await getDb()
  const now = new Date()
  const [rows, matches, reputation] = await Promise.all([
    listMembers(db, ctx, {
      statuses: ctx.role === 'admin' ? undefined : ['active', 'leaving'],
    }),
    listClubMatches(db, ctx, 'active', now),
    getTeamReputation(db, { userId: ctx.userId }, ctx.clubId, now).catch((e: unknown) => {
      if (e instanceof DomainError) return null
      throw e
    }),
  ])
  // Deposits are hidden (lib/features.ts), so a match waiting for one reads as agreed.
  const agreed = matches
    .filter((m) => m.startsAt > now && (m.status === 'confirmed' || m.status === 'pending_deposit'))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  const first = agreed[0]
  const sheet = first?.attendance ? await getMatchAttendance(db, ctx, first.id, now) : null
  const answers = new Map(sheet?.members.map((m) => [m.userId, m.state]))

  const ownPosition = await ownPositionLabel()
  const members = rows.map((m): TeamMember => {
    const state = answers.get(m.userId)
    return {
      userId: m.userId,
      name: m.name,
      position: m.position,
      ownPosition: ownPosition(m),
      photoUrl: fileUrl(m.photoKey),
      role: m.role,
      status: m.status,
      attendance: state === 'going' || m.userId === ctx.userId ? (state ?? null) : null,
    }
  })
  const next: TeamNextMatch | null = first
    ? {
        id: first.id,
        sport: first.sport,
        startsAt: first.startsAt,
        opponent: first.viewerSide === 'host' ? first.guestClubName : first.hostClubName,
        venue: first.venue.name.trim() || null,
        going: sheet?.counts.going ?? null,
        mine: answers.get(ctx.userId) ?? null,
      }
    : null
  return {
    members,
    next,
    upcoming: agreed.length,
    played: reputation?.reliability.matches ?? null,
    noShowRate: reputation?.reliability.noShowRate ?? null,
  }
}
