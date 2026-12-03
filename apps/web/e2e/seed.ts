/**
 * Builds a fresh PGlite database for e2e runs: real migrations + a small club.
 * Run by playwright.config.ts before `next start`. Never used against Postgres.
 */
import { rm } from 'node:fs/promises'
import {
  addMemberByEmail,
  assignPenalty,
  createClub,
  createEvent,
  createMonthlyFund,
  createSeason,
  markAllAttendance,
  resolveClubContext,
  upsertUserFromIdentity,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'

const url = process.env.DATABASE_URL ?? ''
if (!url.startsWith('pglite://')) throw new Error('e2e seed only runs against pglite://')
const dir = url.replace('pglite://', '')
await rm(dir, { recursive: true, force: true })

const db = await createPgliteDatabase(url)
await migratePglite(db)

const admin = await upsertUserFromIdentity(db, {
  clerkId: 'e2e_admin',
  email: 'admin@e2e.test',
  name: 'Tran Manager',
})
const { clubId } = await createClub(
  db,
  { userId: admin.id },
  { name: 'FC Ben Nghe', sport: 'football' },
)
const ctx = { clubId, userId: admin.id, role: 'admin' as const }

const players = [
  ['Nguyen Van An', 'an@e2e.test', 'e2e_member'],
  ['Le Binh', 'binh@e2e.test', null],
  ['Pham Chi', 'chi@e2e.test', null],
  ['Vo Dung', 'dung@e2e.test', null],
] as const
const ids: string[] = []
for (const [name, email, clerkId] of players) {
  const { userId } = await addMemberByEmail(db, ctx, { name, email, position: 'Midfielder' })
  if (clerkId) await upsertUserFromIdentity(db, { clerkId, email, name })
  ids.push(userId)
}

const season = await createSeason(db, ctx, {
  name: 'Season 2026',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
})
const past = await createEvent(db, ctx, {
  title: 'Friendly vs FC Thao Dien',
  type: 'match',
  date: '2026-11-28',
  startTime: '19:00',
  endTime: '21:00',
  location: 'Chao Lua pitch',
  seasonId: season.id,
  matchFee: 100_000,
})
await markAllAttendance(db, ctx, past.id, 'present')
await createEvent(db, ctx, {
  title: 'Fitness training',
  type: 'training',
  date: '2027-01-09',
  startTime: '18:00',
  endTime: '19:30',
  location: 'Hoa Lu pitch',
})
await createMonthlyFund(db, ctx, { title: 'December 2026 fund', amount: 200_000 })
await assignPenalty(db, ctx, { userId: ids[1]!, amount: 50_000, reason: 'Late' })

const check = await resolveClubContext(db, { userId: ids[0]! })
if (check.ctx?.clubId !== clubId) throw new Error('seed: member has no active club')
// Flush PGlite to disk before the web server opens the same directory.
await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
console.log(`e2e seed: club ${clubId}, past match ${past.id}`)
