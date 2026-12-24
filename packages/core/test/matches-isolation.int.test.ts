/**
 * Tenancy of the matches domain. A match between clubs B and C is visible to
 * B and C only: club A never reads or writes it, through any repository
 * function or through raw SQL as scm_app (RLS). Same structure as
 * tenant-isolation.int.test.ts: one case per exported repository function
 * (checked by the meta-test), and B's and C's rows are unchanged at the end.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import { MATCH_SHARED_TABLES, MATCH_TENANT_TABLES } from '../src/db/schema-matches'
import { RESULT_DISPUTE_SHARED_TABLES } from '../src/db/result-dispute-schema'
import { SETTLEMENT_SHARED_TABLES } from '../src/db/schema-settlement'
import { InMemoryVenueObservationSink } from '../src/matches/domain'
import * as repos from '../src/matches/repository'
import {
  createTestDb,
  ctxOf,
  firstRow,
  seedClub,
  seedUser,
  seedVenue,
  type TestDb,
} from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-05-01T00:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const KICKOFF = 100

type Club = { id: string; admin: string; key: string }
let A: Club
let B: Club
let C: Club

/** B hosts, C is the guest: confirmed, checked in, result proposed. */
let bc: { id: string; shareToken: string; depositIds: string[]; refs: string[] }
/** B's open unlisted post and B's draft. */
let bOpen: { id: string; shareToken: string }
let bDraft: { id: string; shareToken: string }
/** A hosts, B is the guest: A's legitimate view of a shared match. */
let ab: { id: string }
/** B–C matches that ended: played (refund owed by B) and a late host cancel (double refund). */
let bcPlayed: { id: string; obligationId: string }
let bcLate: { id: string; obligationId: string }
/** A B–C match whose result the clubs dispute (ADR 0041). */
let bcDisputed: { id: string }
/** A confirmed B–C match before kick-off, with answers and an organiser's note (ADR 0056). */
let bcAhead: { id: string }

const ctx = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const notFound = { code: 'not_found' }
const pitch = { lat: 10.78, lng: 106.7 }
const post = (over: Record<string, unknown> = {}) => ({
  venueId: '7d0c4bde-3f2a-4c55-9a51-222222222222',
  venueName: 'Pitch',
  venueLocation: pitch,
  startsAt: at(KICKOFF).toISOString(),
  endsAt: at(KICKOFF + 1.5).toISOString(),
  pitchType: 'five_a_side' as const,
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even' as const,
  depositAmount: 100_000,
  ...over,
})

async function seed(name: string, account: string): Promise<Club> {
  const admin = await seedUser(t, `${name}Admin`)
  const id = await seedClub(t, `${name} FC`, admin)
  const c = { id, admin, key: '' }
  await repos.setPaymentAccount(t.db, ctx(c), {
    bankBin: '970436',
    accountNumber: account,
    accountName: `${name.toUpperCase()} ADMIN`,
  })
  c.key = (await repos.issueSepayWebhookKey(t.db, ctx(c))).apiKey
  return c
}

const webhook = (id: number, content: string, amount: number, account: string) =>
  JSON.stringify({
    id,
    transactionDate: '2027-05-01 08:00:00',
    accountNumber: account,
    code: null,
    content,
    transferType: 'in',
    transferAmount: amount,
  })

/** md5 of every row that belongs to B or C (match rows by either party). */
async function fingerprint() {
  const ids = `('${B.id}', '${C.id}')`
  const queries: Record<string, string> = {
    match_posts: `select * from match_posts where club_id in ${ids} or guest_club_id in ${ids}`,
    team_reputations: `select * from team_reputations where club_id in ${ids}`,
  }
  for (const table of MATCH_TENANT_TABLES)
    queries[table] = `select * from ${table} where club_id in ${ids}`
  for (const table of [
    ...MATCH_SHARED_TABLES,
    ...SETTLEMENT_SHARED_TABLES,
    ...RESULT_DISPUTE_SHARED_TABLES,
  ]) {
    queries[table] =
      `select * from ${table} where host_club_id in ${ids} and (guest_club_id in ${ids} or guest_club_id is null)`
  }
  const out: Record<string, string> = {}
  for (const [name, q] of Object.entries(queries)) {
    const r = await t.raw.execute(
      sql.raw(
        `select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as h, count(*)::int as n from (${q}) x`,
      ),
    )
    const row = firstRow<{ h: string; n: number }>(r)
    out[name] = `${row.n}:${row.h}`
  }
  return out
}
let before: Record<string, string>

beforeAll(async () => {
  t = await createTestDb()
  A = await seed('Alpha', '1111111')
  B = await seed('Bravo', '2222222')
  C = await seed('Charlie', '3333333')
  await seedVenue(t, post().venueId)

  const d = await repos.createMatchPost(t.db, ctx(B), post(), at(0))
  await repos.openMatchPost(t.db, ctx(B), d.id, at(0))
  const accepted = await repos.acceptMatchPost(t.db, ctx(C), d.shareToken, at(1))
  for (const dep of accepted.deposits) {
    const payee = dep.payeeClubId === B.id ? B : C
    await repos.confirmDepositReceived(t.db, ctx(payee), d.id, dep.id, at(2))
  }
  await repos.checkInToMatch(t.db, ctx(C), d.id, { ...pitch, accuracyM: 5 }, undefined, at(KICKOFF))
  await repos.reportMatchResult(
    t.db,
    ctx(B),
    d.id,
    { outcome: 'played', hostScore: 1, guestScore: 0 },
    at(KICKOFF + 2),
  )
  bc = {
    id: d.id,
    shareToken: d.shareToken,
    depositIds: accepted.deposits.map((x) => x.id),
    refs: accepted.deposits.map((x) => x.referenceCode),
  }
  // A payment B received and could not match: B's review queue.
  await repos.receivePaymentWebhook(
    t.db,
    B.id,
    `Apikey ${B.key}`,
    webhook(500, 'random', 1_000, '2222222'),
    undefined,
    at(2),
  )

  const o = await repos.createMatchPost(t.db, ctx(B), post({ visibility: 'unlisted' }), at(0))
  await repos.openMatchPost(t.db, ctx(B), o.id, at(0))
  bOpen = { id: o.id, shareToken: o.shareToken }
  const dr = await repos.createMatchPost(t.db, ctx(B), post(), at(0))
  bDraft = { id: dr.id, shareToken: dr.shareToken }

  const a = await repos.createMatchPost(t.db, ctx(A), post({ depositAmount: 0 }), at(0))
  await repos.openMatchPost(t.db, ctx(A), a.id, at(0))
  await repos.acceptMatchPost(t.db, ctx(B), a.shareToken, at(1))
  ab = { id: a.id }

  // Two ended B–C matches with obligations, events and a waiver proposal.
  const confirmedBc = async () => {
    const m = await repos.createMatchPost(t.db, ctx(B), post(), at(0))
    await repos.openMatchPost(t.db, ctx(B), m.id, at(0))
    const acc = await repos.acceptMatchPost(t.db, ctx(C), m.shareToken, at(1))
    await repos.confirmDepositReceived(t.db, ctx(B), m.id, acc.deposits[0]!.id, at(2))
    return m.id
  }
  const played = await confirmedBc()
  const score = { outcome: 'played' as const, hostScore: 2, guestScore: 2 }
  await repos.reportMatchResult(t.db, ctx(B), played, score, at(KICKOFF + 2))
  const pv = await repos.reportMatchResult(t.db, ctx(C), played, score, at(KICKOFF + 2))
  bcPlayed = { id: played, obligationId: pv.obligations[0]!.id }
  const late = await confirmedBc()
  const lv = await repos.cancelMatch(t.db, ctx(B), late, at(KICKOFF - 2), { reason: 'weather' })
  bcLate = { id: late, obligationId: lv.obligations[0]!.id }
  const disputed = await confirmedBc()
  await repos.reportMatchResult(
    t.db,
    ctx(B),
    disputed,
    { outcome: 'played', hostScore: 1, guestScore: 0 },
    at(KICKOFF + 2),
  )
  await repos.reportMatchResult(
    t.db,
    ctx(C),
    disputed,
    { outcome: 'played', hostScore: 0, guestScore: 1 },
    at(KICKOFF + 2),
  )
  bcDisputed = { id: disputed }

  // B–C answers and B's note, on a match still ahead (ADR 0056).
  const ahead = await confirmedBc()
  for (const c of [B, C]) {
    await repos.setMyMatchAttendance(t.db, ctx(c), ahead, { state: 'going' }, at(3))
  }
  await repos.setOrganiserNote(t.db, ctx(B), ahead, { text: 'White shirts' }, at(3))
  bcAhead = { id: ahead }

  before = await fingerprint()
})

afterAll(async () => {
  await t?.close()
})

const now = at(KICKOFF + 3)

const cases: Record<string, () => Promise<void>> = {
  createMatchPost: async () => {
    const mine = await repos.createMatchPost(t.db, ctx(A), post({ depositAmount: 0 }), at(0))
    expect(mine.hostClubId).toBe(A.id)
  },
  openMatchPost: async () => {
    await expect(repos.openMatchPost(t.db, ctx(A), bDraft.id, at(0))).rejects.toMatchObject(
      notFound,
    )
  },
  listClubMatches: async () => {
    const ids = [
      ...(await repos.listClubMatches(t.db, ctx(A), 'active', now)),
      ...(await repos.listClubMatches(t.db, ctx(A), 'past', now)),
    ].map((x) => x.id)
    expect(ids).toContain(ab.id)
    for (const other of [bc.id, bOpen.id, bDraft.id]) expect(ids).not.toContain(other)
  },
  getClubMatch: async () => {
    for (const id of [bc.id, bOpen.id, bDraft.id]) {
      await expect(repos.getClubMatch(t.db, ctx(A), id, now)).rejects.toMatchObject(notFound)
    }
    // A sees its own match with B, including B's name (B snapshot), and nothing of B's other matches.
    const own = await repos.getClubMatch(t.db, ctx(A), ab.id, at(2))
    expect(own).toMatchObject({ viewerSide: 'host', guestClubId: B.id, guestClubName: 'Bravo FC' })
  },
  getLatestClubResult: async () => {
    // B and C have a confirmed 2-2; A played neither and gets nothing.
    expect(await repos.getLatestClubResult(t.db, ctx(A))).toBeNull()
    expect(await repos.getLatestClubResult(t.db, ctx(C))).toMatchObject({ matchId: bcPlayed.id })
  },
  listOpenMatchPosts: async () => {
    const ids = (await repos.listOpenMatchPosts(t.db, ctx(A), at(0))).map((x) => x.id)
    for (const other of [bc.id, bOpen.id, bDraft.id]) expect(ids).not.toContain(other)
  },
  getMatchPostByShareToken: async () => {
    await expect(repos.getMatchPostByShareToken(t.db, bc.shareToken, at(0))).rejects.toMatchObject(
      notFound,
    )
    await expect(
      repos.getMatchPostByShareToken(t.db, bDraft.shareToken, at(0)),
    ).rejects.toMatchObject(notFound)
    // The holder of an open post's link sees the public projection only.
    const p = await repos.getMatchPostByShareToken(t.db, bOpen.shareToken, at(0))
    expect(JSON.stringify(p)).not.toMatch(/BRAVO ADMIN|accountNumber|payee/)
  },
  acceptMatchPost: async () => {
    for (const token of [bc.shareToken, bDraft.shareToken]) {
      await expect(repos.acceptMatchPost(t.db, ctx(A), token, at(1))).rejects.toMatchObject(
        notFound,
      )
    }
  },
  cancelMatch: async () => {
    await expect(repos.cancelMatch(t.db, ctx(A), bc.id, at(1))).rejects.toMatchObject(notFound)
    await expect(repos.cancelMatch(t.db, ctx(A), bOpen.id, at(1))).rejects.toMatchObject(notFound)
  },
  reportMatchResult: async () => {
    await expect(
      repos.reportMatchResult(t.db, ctx(A), bc.id, { outcome: 'no_show_host' }, now),
    ).rejects.toMatchObject(notFound)
  },
  confirmMatchResult: async () => {
    await expect(repos.confirmMatchResult(t.db, ctx(A), bc.id, now)).rejects.toMatchObject(notFound)
  },
  rateOpponent: async () => {
    await expect(repos.rateOpponent(t.db, ctx(A), bc.id, { score: 1 }, now)).rejects.toMatchObject(
      notFound,
    )
  },
  checkInToMatch: async () => {
    const sink = new InMemoryVenueObservationSink()
    await expect(
      repos.checkInToMatch(t.db, ctx(A), bc.id, { ...pitch, accuracyM: 5 }, sink, at(KICKOFF)),
    ).rejects.toMatchObject(notFound)
    expect(sink.items).toEqual([])
  },
  listMatchDeposits: async () => {
    await expect(repos.listMatchDeposits(t.db, ctx(A), bc.id, now)).rejects.toMatchObject(notFound)
  },
  confirmDepositReceived: async () => {
    await expect(
      repos.confirmDepositReceived(t.db, ctx(A), bc.id, bc.depositIds[0]!, now),
    ).rejects.toMatchObject(notFound)
    // B–C deposit through A's own match id: not found either.
    await expect(
      repos.confirmDepositReceived(t.db, ctx(A), ab.id, bc.depositIds[0]!, now),
    ).rejects.toMatchObject(notFound)
  },
  getPaymentAccount: async () => {
    expect((await repos.getPaymentAccount(t.db, ctx(A)))!.accountNumber).toBe('1111111')
  },
  setPaymentAccount: async () => {
    const r = await repos.setPaymentAccount(t.db, ctx(A), {
      bankBin: '970436',
      accountNumber: '1111111',
      accountName: 'ALPHA ADMIN',
    })
    expect(r.accountNumber).toBe('1111111') // B's account is checked by the fingerprint
  },
  issueSepayWebhookKey: async () => {
    const { apiKey, webhookPath } = await repos.issueSepayWebhookKey(t.db, ctx(A))
    A.key = apiKey
    expect(webhookPath).toContain(A.id)
    // A's key never opens B's webhook.
    await expect(
      repos.receivePaymentWebhook(t.db, B.id, `Apikey ${apiKey}`, webhook(1, 'x', 1, '2222222')),
    ).rejects.toMatchObject({ problemCode: 'webhook_unauthorized' })
  },
  listBankTransactions: async () => {
    const list = await repos.listBankTransactions(t.db, ctx(A))
    expect(list.map((x) => x.providerTxId)).not.toContain('500')
  },
  receivePaymentWebhook: async () => {
    // A payment to A quoting B–C references never touches their deposits.
    const r = await repos.receivePaymentWebhook(
      t.db,
      A.id,
      `Apikey ${A.key}`,
      webhook(501, `deposit ${bc.refs.join(' ')}`, 100_000, '1111111'),
      undefined,
      now,
    )
    expect(r).toMatchObject({ matchStatus: 'unmatched', reason: 'unknown_reference' })
  },
  getTeamReputation: async () => {
    // Public by design: the aggregate only, never the matches behind it.
    const rep = await repos.getTeamReputation(t.db, { userId: A.admin }, C.id)
    expect(Object.keys(rep).sort()).toEqual([
      'clubId',
      'fairPlay',
      'level',
      'reliability',
      'settlement',
      'updatedAt',
    ])
    // Counts only: no amounts, no counterparties.
    expect(Object.keys(rep.settlement).sort()).toEqual([
      'flagged',
      'oldestOverdueAt',
      'oldestOverdueDays',
      'overdue',
      'settled',
      'settledLate',
      'unpaidObligationsCount',
    ])
  },
  listObligations: async () => {
    const mine = await repos.listObligations(t.db, ctx(A), {}, now)
    const ids = mine.map((o) => o.id)
    for (const other of [bcPlayed.obligationId, bcLate.obligationId]) {
      expect(ids).not.toContain(other)
    }
    expect(mine.every((o) => o.debtorClubId === A.id || o.creditorClubId === A.id)).toBe(true)
  },
  getObligation: async () => {
    for (const id of [bcPlayed.obligationId, bcLate.obligationId]) {
      await expect(repos.getObligation(t.db, ctx(A), id, now)).rejects.toMatchObject(notFound)
    }
  },
  markObligationPaid: async () => {
    await expect(
      repos.markObligationPaid(t.db, ctx(A), bcPlayed.obligationId, {}, now),
    ).rejects.toMatchObject(notFound)
  },
  confirmObligationReceipt: async () => {
    await expect(
      repos.confirmObligationReceipt(t.db, ctx(A), bcPlayed.obligationId, now),
    ).rejects.toMatchObject(notFound)
  },
  openObligationDispute: async () => {
    await expect(
      repos.openObligationDispute(t.db, ctx(A), bcLate.obligationId, { reason: 'other' }, now),
    ).rejects.toMatchObject(notFound)
  },
  resolveObligationDispute: async () => {
    await expect(
      repos.resolveObligationDispute(
        t.db,
        ctx(A),
        bcLate.obligationId,
        { outcome: 'written_off' },
        now,
      ),
    ).rejects.toMatchObject(notFound)
  },
  writeOffObligation: async () => {
    await expect(
      repos.writeOffObligation(t.db, ctx(A), bcPlayed.obligationId, now),
    ).rejects.toMatchObject(notFound)
  },
  proposeSettlementWaiver: async () => {
    await expect(
      repos.proposeSettlementWaiver(t.db, ctx(A), bcLate.id, { reason: 'mutual_agreement' }, now),
    ).rejects.toMatchObject(notFound)
  },
  answerSettlementWaiver: async () => {
    await expect(
      repos.answerSettlementWaiver(t.db, ctx(A), bcLate.id, { accept: true }, now),
    ).rejects.toMatchObject(notFound)
  },
  getResultDispute: async () => {
    await expect(repos.getResultDispute(t.db, ctx(A), bcDisputed.id, now)).rejects.toMatchObject(
      notFound,
    )
    // B sees its own dispute.
    expect((await repos.getResultDispute(t.db, ctx(B), bcDisputed.id, now)).status).toBe('open')
  },
  appealResultDispute: async () => {
    await expect(
      repos.appealResultDispute(t.db, ctx(A), bcDisputed.id, { reason: 'new_evidence' }, now),
    ).rejects.toMatchObject(notFound)
  },
  getMatchAttendance: async () => {
    await expect(repos.getMatchAttendance(t.db, ctx(A), bcAhead.id, at(4))).rejects.toMatchObject(
      notFound,
    )
    // On a shared match, A's sheet holds A's people only.
    const own = await repos.getMatchAttendance(t.db, ctx(A), ab.id, at(4))
    expect(own.members.map((x) => x.userId)).toEqual([A.admin])
  },
  setMyMatchAttendance: async () => {
    await expect(
      repos.setMyMatchAttendance(t.db, ctx(A), bcAhead.id, { state: 'going' }, at(4)),
    ).rejects.toMatchObject(notFound)
  },
  setMemberMatchAttendance: async () => {
    await expect(
      repos.setMemberMatchAttendance(t.db, ctx(A), bcAhead.id, B.admin, { state: 'absent' }, at(4)),
    ).rejects.toMatchObject(notFound)
    // B's member through A's own match with B: not A's to answer for.
    await expect(
      repos.setMemberMatchAttendance(t.db, ctx(A), ab.id, B.admin, { state: 'absent' }, at(4)),
    ).rejects.toMatchObject(notFound)
  },
  setOrganiserNote: async () => {
    await expect(
      repos.setOrganiserNote(t.db, ctx(A), bcAhead.id, { text: 'x' }, at(4)),
    ).rejects.toMatchObject(notFound)
  },
  listMatchEvents: async () => {
    for (const id of [bcPlayed.id, bcLate.id, bc.id, bcDisputed.id]) {
      await expect(repos.listMatchEvents(t.db, ctx(A), id)).rejects.toMatchObject(notFound)
    }
    // A reads its own match's log (empty: nothing happened yet).
    expect(await repos.listMatchEvents(t.db, ctx(A), ab.id)).toEqual([])
  },
}

describe('matches tenancy: club A versus the B–C match', () => {
  for (const [name, run] of Object.entries(cases)) test(name, run)

  test('every exported repository function has an isolation case', () => {
    const exported = Object.entries(repos)
      .filter(([, v]) => typeof v === 'function')
      .map(([k]) => k)
      .sort()
    expect(Object.keys(cases).sort()).toEqual(exported)
  })

  const asA = <T>(q: string) =>
    withClub(t.db, ctx(A), (tx) => tx.execute(sql.raw(q))).then((r) => firstRow<T>(r))
  const asB = <T>(q: string) =>
    withClub(t.db, ctx(B), (tx) => tx.execute(sql.raw(q))).then((r) => firstRow<T>(r))
  const rlsError = (e: unknown) =>
    /row-level security|violates|guest is set once|host cannot change/.test(
      String((e as { cause?: Error }).cause?.message ?? (e as Error).message),
    )

  test('RLS: result disputes and decisions are visible to the two parties only', async () => {
    for (const table of RESULT_DISPUTE_SHARED_TABLES) {
      const q = `select count(*)::int as n from ${table} where match_id = '${bcDisputed.id}'`
      expect((await asA<{ n: number }>(q)).n, `${table} leaks to A`).toBe(0)
    }
    expect(
      (
        await asB<{ n: number }>(
          `select count(*)::int as n from result_disputes where match_id = '${bcDisputed.id}'`,
        )
      ).n,
    ).toBe(1)
    // A cannot open a dispute on someone else's match.
    await expect(
      asA(
        `insert into result_disputes (id, match_id, host_club_id, guest_club_id, status, opened_at,
           host_claim_outcome, host_claimed_at, guest_claim_outcome, guest_claimed_at)
         values (gen_random_uuid(), '${bcPlayed.id}', '${B.id}', '${C.id}', 'open', now(),
           'played', now(), 'no_show_guest', now())`,
      ),
    ).rejects.toSatisfy(rlsError)
  })

  test('RLS: shared rows are visible to the two parties only', async () => {
    for (const table of MATCH_SHARED_TABLES) {
      const match = table === 'match_organiser_notes' ? bcAhead : bc
      const n = await asA<{ n: number }>(
        `select count(*)::int as n from ${table} where match_id = '${match.id}'`,
      )
      expect(n.n, `${table} leaks to A`).toBe(0)
      const own = await asB<{ n: number }>(
        `select count(*)::int as n from ${table} where match_id = '${match.id}'`,
      )
      if (table !== 'fair_play_ratings') expect(own.n, `${table} visible to B`).toBeGreaterThan(0)
    }
    const posts = await asA<{ n: number }>(
      `select count(*)::int as n from match_posts where id in ('${bc.id}', '${bDraft.id}', '${bOpen.id}')`,
    )
    expect(posts.n).toBe(0)
  })

  test('RLS: tenant rows of the matches domain stay in their club', async () => {
    for (const table of MATCH_TENANT_TABLES) {
      const n = await asA<{ n: number }>(
        `select count(*)::int as n from ${table} where club_id in ('${B.id}', '${C.id}')`,
      )
      expect(n.n, `${table} leaks`).toBe(0)
    }
    // Even the opponent does not see the other side's check-ins (player locations).
    const c = await asB<{ n: number }>(
      `select count(*)::int as n from checkins where club_id = '${C.id}'`,
    )
    expect(c.n).toBe(0)
  })

  test('RLS: an unlisted open post is visible only with its token', async () => {
    const without = await asA<{ n: number }>(
      `select count(*)::int as n from match_posts where id = '${bOpen.id}'`,
    )
    expect(without.n).toBe(0)
    const withToken = await withClub(t.db, ctx(A), async (tx) => {
      await tx.execute(sql`select set_config('app.share_token', ${bOpen.shareToken}, true)`)
      return firstRow<{ n: number }>(
        await tx.execute(
          sql.raw(`select count(*)::int as n from match_posts where id = '${bOpen.id}'`),
        ),
      )
    })
    expect(withToken.n).toBe(1)
  })

  test('RLS: A cannot write B–C rows, even with forged parties', async () => {
    const upd = await withClub(t.db, ctx(A), (tx) =>
      tx.execute(sql.raw(`update deposits set status = 'forfeited' where match_id = '${bc.id}'`)),
    )
    expect((upd as { affectedRows?: number }).affectedRows ?? 0).toBe(0)
    // Claiming to be host of B–C's match: RLS refuses; naming B and C: RLS refuses.
    for (const [host, guest] of [
      [A.id, C.id],
      [B.id, C.id],
    ]) {
      await expect(
        withClub(t.db, ctx(A), (tx) =>
          tx.execute(
            sql.raw(
              `insert into match_results (match_id, host_club_id, guest_club_id, outcome, proposed_by, proposed_at)
               values ('${bc.id}', '${host}', '${guest}', 'no_show_host', 'host', now())`,
            ),
          ),
        ),
      ).rejects.toSatisfy(rlsError)
    }
    // Team reputation: only own row or an opponent's.
    await expect(
      withClub(t.db, ctx(A), (tx) =>
        tx.execute(
          sql.raw(
            `update team_reputations set no_shows = 99 where club_id = '${C.id}' returning club_id`,
          ),
        ),
      ).then((r) => (r as { rows: unknown[] }).rows.length),
    ).resolves.toBe(0)
  })

  test('RLS: A cannot read or write B–C settlement rows, nor forge their events', async () => {
    for (const table of SETTLEMENT_SHARED_TABLES) {
      const r = await asA<{ n: number }>(
        `select count(*)::int as n from ${table} where match_id in ('${bcPlayed.id}', '${bcLate.id}')`,
      )
      expect(r.n).toBe(0)
    }
    const upd = await withClub(t.db, ctx(A), (tx) =>
      tx.execute(
        sql.raw(
          `update settlement_obligations set status = 'written_off' where id = '${bcLate.obligationId}' returning id`,
        ),
      ),
    )
    expect((upd as { rows: unknown[] }).rows).toHaveLength(0)
    // An event naming A as host of B–C's match: refused (the match is not A's).
    await expect(
      withClub(t.db, ctx(A), (tx) =>
        tx.execute(
          sql.raw(
            `insert into match_events (id, match_id, host_club_id, guest_club_id, code, actor, at)
             values (gen_random_uuid(), '${bcPlayed.id}', '${A.id}', '${C.id}', 'settlement_receipt_confirmed', 'host', now())`,
          ),
        ),
      ),
    ).rejects.toSatisfy(rlsError)
    // An obligation forged onto B–C with A as a party: refused by RLS and the composite FK.
    await expect(
      withClub(t.db, ctx(A), (tx) =>
        tx.execute(
          sql.raw(
            `insert into settlement_obligations (id, match_id, host_club_id, guest_club_id, debtor_club_id, creditor_club_id, kind, reason, amount, reference_code, due_at)
             values (gen_random_uuid(), '${bcPlayed.id}', '${B.id}', '${A.id}', '${B.id}', '${A.id}', 'refund', 'match_played', 1, 'RFFORGED00', now())`,
          ),
        ),
      ),
    ).rejects.toSatisfy(rlsError)
  })

  test('the event log is append-only, even for the parties', async () => {
    await expect(
      withClub(t.db, ctx(B), (tx) =>
        tx.execute(sql.raw(`update match_events set code = 'settlement_receipt_confirmed'`)),
      ),
    ).rejects.toThrow()
    const del = withClub(t.db, ctx(B), (tx) =>
      tx.execute(sql.raw(`delete from match_events where match_id = '${bcPlayed.id}'`)),
    )
    await expect(del).rejects.toThrow()
  })

  test('the sweeper role reads deadline columns only and writes nothing', async () => {
    const asSystem = (q: string) =>
      t.db.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_match_system`)
        return tx.execute(sql.raw(q))
      })
    await expect(
      asSystem(`select id, status, due_at from settlement_obligations`),
    ).resolves.toBeTruthy()
    for (const q of [
      `select amount from settlement_obligations`,
      `select reference_code from settlement_obligations`,
      `select venue_name from match_posts`,
      `select payee_account_number from match_posts`,
      `select host_score from match_results`,
      `select * from deposits`,
      `select * from payment_accounts`,
      `select * from match_events`,
      `update match_posts set status = 'expired'`,
      `update settlement_obligations set overdue_at = now()`,
    ]) {
      await expect(asSystem(q), q).rejects.toSatisfy((e: unknown) =>
        /permission denied/.test(
          String((e as { cause?: Error }).cause?.message ?? (e as Error).message),
        ),
      )
    }
  })

  test('trigger: the guest is set once, only by the accepting club itself', async () => {
    // A (host of its own open post) cannot pull C in as guest.
    const own = await repos.createMatchPost(t.db, ctx(A), post({ depositAmount: 0 }), at(0))
    await repos.openMatchPost(t.db, ctx(A), own.id, at(0))
    await expect(
      withClub(t.db, ctx(A), (tx) =>
        tx.execute(
          sql.raw(
            `update match_posts set guest_club_id = '${C.id}', status = 'confirmed' where id = '${own.id}'`,
          ),
        ),
      ),
    ).rejects.toSatisfy(rlsError)
    // B (host of B–C) cannot swap the guest.
    await expect(
      withClub(t.db, ctx(B), (tx) =>
        tx.execute(
          sql.raw(`update match_posts set guest_club_id = '${A.id}' where id = '${bc.id}'`),
        ),
      ),
    ).rejects.toSatisfy(rlsError)
  })

  test("B's and C's rows are unchanged after all of the above", async () => {
    expect(await fingerprint()).toEqual(before)
  })
})
