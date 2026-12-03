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
  name: 'Trần Quản Lý',
})
const { clubId } = await createClub(
  db,
  { userId: admin.id },
  { name: 'FC Bến Nghé', sport: 'football' },
)
const ctx = { clubId, userId: admin.id, role: 'admin' as const }

const players = [
  ['Nguyễn Văn An', 'an@e2e.test', 'e2e_member'],
  ['Lê Bình', 'binh@e2e.test', null],
  ['Phạm Chí', 'chi@e2e.test', null],
  ['Võ Dũng', 'dung@e2e.test', null],
] as const
const ids: string[] = []
for (const [name, email, clerkId] of players) {
  const { userId } = await addMemberByEmail(db, ctx, { name, email, position: 'Tiền vệ' })
  if (clerkId) await upsertUserFromIdentity(db, { clerkId, email, name })
  ids.push(userId)
}

const season = await createSeason(db, ctx, {
  name: 'Mùa 2026',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
})
const past = await createEvent(db, ctx, {
  title: 'Giao hữu với FC Thảo Điền',
  type: 'match',
  date: '2026-11-28',
  startTime: '19:00',
  endTime: '21:00',
  location: 'Sân Chảo Lửa',
  seasonId: season.id,
  matchFee: 100_000,
})
await markAllAttendance(db, ctx, past.id, 'present')
await createEvent(db, ctx, {
  title: 'Tập thể lực',
  type: 'training',
  date: '2027-01-09',
  startTime: '18:00',
  endTime: '19:30',
  location: 'Sân Hoa Lư',
})
await createMonthlyFund(db, ctx, { title: 'Quỹ tháng 12/2026', amount: 200_000 })
await assignPenalty(db, ctx, { userId: ids[1]!, amount: 50_000, reason: 'Đi muộn' })

const check = await resolveClubContext(db, { userId: ids[0]! })
if (check.ctx?.clubId !== clubId) throw new Error('seed: member has no active club')
// Flush PGlite to disk before the web server opens the same directory.
await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
console.log(`e2e seed: club ${clubId}, past match ${past.id}`)
