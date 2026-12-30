/**
 * Match lifecycle on a real Postgres (PGlite) with RLS: post, share, accept,
 * deposits (VietQR + SePay reconciliation + manual), check-in, results,
 * fair play and reputation, plus the unhappy paths (no-show, late cancel,
 * expiry, races, disputes).
 */
import type { MatchPostInput } from '@scm/contract'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { deposits as depositsTable } from '../src/db/schema-matches'
import { hasValidCrc, InMemoryVenueObservationSink, parseTlv } from '../src/matches/domain'
import * as m from '../src/matches/repository'
import { observations } from '../src/db/venue-schema'
import { venueTruthObservationSink } from '../src/matches/venue-sink'
import {
  createTestDb,
  ctxOf,
  seedClub,
  seedMember,
  seedUser,
  seedVenue,
  type TestDb,
} from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-03-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)
const KICKOFF_H = 120 // matches start five days after T0

type Club = { id: string; admin: string; member: string }
let host: Club
let guest: Club
let third: Club

async function club(name: string): Promise<Club> {
  const admin = await seedUser(t, `${name}Admin`)
  const member = await seedUser(t, `${name}Player`)
  const id = await seedClub(t, `${name} FC`, admin)
  await seedMember(t, id, member)
  return { id, admin, member }
}
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const member = (c: Club) => ctxOf(c.id, c.member, 'member')

const pitch = { lat: 10.7769, lng: 106.7009 }
const VENUE_ID = '7d0c4bde-3f2a-4c55-9a51-111111111111'
const post = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueId: VENUE_ID,
  venueName: 'Pitch 7, District 1',
  venueLocation: pitch,
  startsAt: at(KICKOFF_H).toISOString(),
  endsAt: at(KICKOFF_H + 1.5).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 2,
  levelMax: 3,
  feeSplit: 'split_even',
  pitchFee: 600_000,
  depositAmount: 200_000,
  lateCancelHours: 24,
  visibility: 'unlisted',
  ...over,
})

const ACCOUNT_H = {
  bankBin: '970436',
  accountNumber: '0011001234567',
  accountName: 'NGUYEN VAN HOST',
}
const ACCOUNT_G = { bankBin: '970416', accountNumber: '257678859', accountName: 'TRAN THI GUEST' }

/** Host creates + opens, guest accepts. Returns the guest's view. */
async function acceptedMatch(over: Partial<MatchPostInput> = {}, acceptAt = at(1)) {
  const draft = await m.createMatchPost(t.db, admin(host), post(over), at(0))
  await m.openMatchPost(t.db, admin(host), draft.id, at(0))
  return m.acceptMatchPost(t.db, admin(guest), draft.shareToken, acceptAt)
}

/** The guest's deposit confirmed by the host by hand -> confirmed. */
async function confirmedMatch(over: Partial<MatchPostInput> = {}) {
  const g = await acceptedMatch(over)
  for (const d of g.deposits) {
    await m.confirmDepositReceived(t.db, admin(host), g.id, d.id, at(2))
  }
  return m.getClubMatch(t.db, admin(host), g.id, at(2))
}

function sepayBody(
  id: number,
  content: string,
  amount: number,
  accountNumber = ACCOUNT_H.accountNumber,
) {
  return JSON.stringify({
    id,
    gateway: 'Vietcombank',
    transactionDate: '2027-03-01 09:00:00',
    accountNumber,
    code: null,
    content,
    transferType: 'in',
    transferAmount: amount,
    accumulated: 0,
    subAccount: '',
    referenceCode: 'FT27060',
    description: '',
  })
}

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Host')
  guest = await club('Guest')
  third = await club('Third')
  await seedVenue(t, VENUE_ID)
  await m.setPaymentAccount(t.db, admin(host), ACCOUNT_H)
})

afterAll(async () => {
  await t?.close()
})

describe('posting and sharing', () => {
  test('a deposit needs a receiving account; drafts are not shared', async () => {
    await expect(m.createMatchPost(t.db, admin(third), post(), at(0))).rejects.toMatchObject({
      problemCode: 'payment_account_required',
    })
    await expect(m.createMatchPost(t.db, member(host), post(), at(0))).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(
      m.createMatchPost(
        t.db,
        admin(host),
        post({ startsAt: at(-1).toISOString(), endsAt: at(1).toISOString() }),
        at(0),
      ),
    ).rejects.toMatchObject({ problemCode: 'match_already_started' })
    const draft = await m.createMatchPost(t.db, admin(host), post(), at(0))
    expect(draft).toMatchObject({
      status: 'draft',
      viewerSide: 'host',
      guestClubId: null,
      deposits: [],
    })
    await expect(m.getMatchPostByShareToken(t.db, draft.shareToken, at(0))).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(
      m.acceptMatchPost(t.db, admin(guest), draft.shareToken, at(0)),
    ).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  test('an open post is visible by link without sign-in, with no bank details', async () => {
    const draft = await m.createMatchPost(t.db, admin(host), post(), at(0))
    const opened = await m.openMatchPost(t.db, admin(host), draft.id, at(0))
    expect(opened.status).toBe('open')
    await expect(m.openMatchPost(t.db, admin(host), draft.id, at(0))).rejects.toMatchObject({
      problemCode: 'match_not_draft',
    })
    const preview = await m.getMatchPostByShareToken(t.db, draft.shareToken, at(0))
    expect(preview).toMatchObject({
      id: draft.id,
      status: 'open',
      hostClubName: 'Host FC',
      depositAmount: 200_000,
    })
    expect(JSON.stringify(preview)).not.toContain(ACCOUNT_H.accountNumber)
    // A way to contact the host is for the clubs that sign in, not for whoever has the link.
    const typed = await m.createMatchPost(
      t.db,
      admin(host),
      post({ note: 'Zalo 0912 345 678', visibility: 'public' }),
      at(0),
    )
    expect((await m.openMatchPost(t.db, admin(host), typed.id, at(0))).note).toBe(
      'Zalo 0912 345 678',
    )
    expect((await m.getMatchPostByShareToken(t.db, typed.shareToken, at(0))).note).toBeNull()
    const others = await m.listOpenMatchPosts(t.db, admin(guest), at(0))
    expect(others.find((p) => p.id === typed.id)?.note).toBe('Zalo 0912 345 678')
    await m.cancelMatch(t.db, admin(host), typed.id, at(0))
    // After the accept cut-off the link shows it as expired.
    expect(
      (await m.getMatchPostByShareToken(t.db, draft.shareToken, at(KICKOFF_H - 3))).status,
    ).toBe('expired')
    await expect(m.getMatchPostByShareToken(t.db, 'nope', at(0))).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(m.getMatchPostByShareToken(t.db, 'x'.repeat(22), at(0))).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  test('the feed lists public open posts of other clubs only', async () => {
    const pub = await m.createMatchPost(t.db, admin(host), post({ visibility: 'public' }), at(0))
    await m.openMatchPost(t.db, admin(host), pub.id, at(0))
    const feedGuest = await m.listOpenMatchPosts(t.db, member(guest), at(0))
    expect(feedGuest.map((p) => p.id)).toContain(pub.id)
    expect(feedGuest.every((p) => p.visibility === 'public' && p.status === 'open')).toBe(true)
    expect((await m.listOpenMatchPosts(t.db, admin(host), at(0))).map((p) => p.id)).not.toContain(
      pub.id,
    )
    expect(
      (await m.listOpenMatchPosts(t.db, member(guest), at(KICKOFF_H - 2))).map((p) => p.id),
    ).not.toContain(pub.id)
  })
})

describe('accepting', () => {
  test('a deposit needs the guest account (refunds go there); the host cannot accept its own post', async () => {
    const draft = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), draft.id, at(0))
    await expect(
      m.acceptMatchPost(t.db, admin(host), draft.shareToken, at(1)),
    ).rejects.toMatchObject({
      problemCode: 'own_match',
    })
    await expect(
      m.acceptMatchPost(t.db, admin(guest), draft.shareToken, at(1)),
    ).rejects.toMatchObject({
      problemCode: 'payment_account_required',
    })
    await expect(
      m.acceptMatchPost(t.db, member(guest), draft.shareToken, at(1)),
    ).rejects.toMatchObject({
      code: 'forbidden',
    })
    await m.setPaymentAccount(t.db, admin(guest), ACCOUNT_G)
    const g = await m.acceptMatchPost(t.db, admin(guest), draft.shareToken, at(1))
    expect(g).toMatchObject({
      status: 'pending_deposit',
      viewerSide: 'guest',
      guestClubId: guest.id,
      guestClubName: 'Guest FC',
      depositDueAt: at(25),
    })
    // Only the guest pays a deposit (Art. 328: the host's commitment is the double refund).
    expect(g.deposits).toHaveLength(1)
    expect(g.deposits[0]).toMatchObject({ payerSide: 'guest', payeeClubId: host.id })
  })

  test('the guest pays the host directly; the payer gets a VietQR, members see no bank details', async () => {
    const g = await acceptedMatch()
    expect(g.deposits).toHaveLength(1)
    const mine = g.deposits[0]!
    expect(mine).toMatchObject({
      payerSide: 'guest',
      payeeClubId: host.id,
      amount: 200_000,
      status: 'pending',
      payee: ACCOUNT_H,
    })
    expect(mine.referenceCode).toMatch(/^DP[0-9A-Z]{9}$/)
    const qr = mine.vietQr!
    expect(hasValidCrc(qr)).toBe(true)
    const top = parseTlv(qr)
    expect(top.get('54')).toBe('200000')
    expect(parseTlv(top.get('62')!).get('08')).toBe(mine.referenceCode)
    expect(parseTlv(parseTlv(top.get('38')!).get('01')!).get('01')).toBe(ACCOUNT_H.accountNumber)

    const asMember = await m.getClubMatch(t.db, member(guest), g.id, at(1))
    expect(asMember.deposits.every((d) => d.payee === null && d.vietQr === null)).toBe(true)
    // The payee (host) sees the deposit, but no QR: it does not pay it.
    const hostView = await m.listMatchDeposits(t.db, admin(host), g.id, at(1))
    expect(hostView).toHaveLength(1)
    expect(hostView[0]!.vietQr).toBeNull()
  })

  test('two clubs race for the same post: one wins', async () => {
    await m.setPaymentAccount(t.db, admin(third), { ...ACCOUNT_G, accountNumber: '99887766' })
    const draft = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), draft.id, at(0))
    const results = await Promise.allSettled([
      m.acceptMatchPost(t.db, admin(guest), draft.shareToken, at(1)),
      m.acceptMatchPost(t.db, admin(third), draft.shareToken, at(1)),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(loser.reason).toMatchObject({ code: 'not_found' })
  })

  test('no deposit: accepted means confirmed', async () => {
    const g = await acceptedMatch({ depositAmount: 0 })
    expect(g).toMatchObject({ status: 'confirmed', deposits: [], depositDueAt: null })
  })
})

describe('deposits and reconciliation', () => {
  test('SePay webhook: authenticated, idempotent, matched by reference + amount', async () => {
    const g = await acceptedMatch()
    const guestDeposit = g.deposits.find((d) => d.payerSide === 'guest')!

    await expect(
      m.receivePaymentWebhook(t.db, host.id, 'Apikey nope', sepayBody(1, 'x', 1), undefined, at(2)),
    ).rejects.toMatchObject({ problemCode: 'webhook_unauthorized' })
    const { apiKey, webhookPath } = await m.issueSepayWebhookKey(t.db, admin(host))
    expect(webhookPath).toBe(`/v1/webhooks/sepay/${host.id}`)
    expect((await m.getPaymentAccount(t.db, admin(host)))!.sepayConnected).toBe(true)
    const auth = `Apikey ${apiKey}`
    await expect(
      m.receivePaymentWebhook(t.db, 'not-a-uuid', auth, sepayBody(1, 'x', 1), undefined, at(2)),
    ).rejects.toMatchObject({ problemCode: 'webhook_unauthorized' })

    const noise = await m.receivePaymentWebhook(
      t.db,
      host.id,
      auth,
      sepayBody(10, 'lunch', 50_000),
      undefined,
      at(2),
    )
    expect(noise).toEqual({ duplicate: false, matchStatus: 'unmatched', reason: 'no_reference' })
    const short = await m.receivePaymentWebhook(
      t.db,
      host.id,
      auth,
      sepayBody(11, `deposit ${guestDeposit.referenceCode}`, 100_000),
      undefined,
      at(2),
    )
    expect(short.reason).toBe('amount_mismatch')

    const content = `TRAN THI B transfer ${guestDeposit.referenceCode.toLowerCase()} deposit`
    const ok = await m.receivePaymentWebhook(
      t.db,
      host.id,
      auth,
      sepayBody(12, content, 200_000),
      undefined,
      at(2),
    )
    expect(ok).toEqual({ duplicate: false, matchStatus: 'matched', reason: null })
    const again = await m.receivePaymentWebhook(
      t.db,
      host.id,
      auth,
      sepayBody(12, content, 200_000),
      undefined,
      at(2),
    )
    expect(again).toEqual({ duplicate: true, matchStatus: 'matched', reason: null })
    const twice = await m.receivePaymentWebhook(
      t.db,
      host.id,
      auth,
      sepayBody(13, content, 200_000),
      undefined,
      at(2),
    )
    expect(twice.reason).toBe('deposit_not_pending')

    const view = await m.getClubMatch(t.db, admin(guest), g.id, at(2))
    expect(view.status).toBe('confirmed') // the only deposit is in
    expect(view.deposits[0]).toMatchObject({ status: 'paid', vietQr: null })

    const unmatched = await m.listBankTransactions(t.db, admin(host), 'unmatched')
    expect(unmatched.map((x) => x.providerTxId).sort()).toEqual(['10', '11', '13'])
    expect((await m.listBankTransactions(t.db, admin(host))).length).toBe(4)
    const [row] = await t.raw
      .select()
      .from(depositsTable)
      .where(eq(depositsTable.id, guestDeposit.id))
    expect(row!.reconciledTxId).not.toBeNull()

    // Only the payee confirms by hand; a confirmed deposit cannot be confirmed again.
    const other = await acceptedMatch()
    await expect(
      m.confirmDepositReceived(t.db, admin(guest), other.id, other.deposits[0]!.id, at(3)),
    ).rejects.toMatchObject({
      problemCode: 'not_deposit_payee',
    })
    const done = await m.confirmDepositReceived(
      t.db,
      admin(host),
      other.id,
      other.deposits[0]!.id,
      at(3),
    )
    expect(done.status).toBe('confirmed')
    await expect(
      m.confirmDepositReceived(t.db, admin(host), other.id, other.deposits[0]!.id, at(3)),
    ).rejects.toMatchObject({
      problemCode: 'deposit_not_pending',
    })
  })

  test('unpaid deposits expire the match; a late payment goes to manual review', async () => {
    const g = await acceptedMatch()
    const ref = g.deposits[0]!.referenceCode
    const late = await m.getClubMatch(t.db, admin(host), g.id, at(25))
    expect(late.status).toBe('expired')
    expect(late.deposits[0]!.status).toBe('waived')
    const { apiKey } = await m.issueSepayWebhookKey(t.db, admin(host))
    const r = await m.receivePaymentWebhook(
      t.db,
      host.id,
      `Apikey ${apiKey}`,
      sepayBody(99, ref, 200_000),
      undefined,
      at(26),
    )
    expect(r).toMatchObject({ matchStatus: 'unmatched', reason: 'deposit_not_pending' })
  })

  test('the same webhook id from another provider account is independent per club', async () => {
    const { apiKey } = await m.issueSepayWebhookKey(t.db, admin(guest))
    const r = await m.receivePaymentWebhook(
      t.db,
      guest.id,
      `Apikey ${apiKey}`,
      sepayBody(12, 'x', 1, ACCOUNT_G.accountNumber),
      undefined,
      at(2),
    )
    expect(r.duplicate).toBe(false)
  })
})

describe('match day', () => {
  test('check-in validates time and place and emits a venue observation', async () => {
    const c = await confirmedMatch()
    const sink = new InMemoryVenueObservationSink()
    const kickoff = at(KICKOFF_H)
    await expect(
      m.checkInToMatch(
        t.db,
        member(guest),
        c.id,
        { ...pitch, accuracyM: 10 },
        sink,
        at(KICKOFF_H - 2),
      ),
    ).rejects.toMatchObject({ problemCode: 'checkin_window_closed' })
    await expect(
      m.checkInToMatch(
        t.db,
        member(guest),
        c.id,
        { lat: pitch.lat + 0.01, lng: pitch.lng, accuracyM: 10 },
        sink,
        kickoff,
      ),
    ).rejects.toMatchObject({ problemCode: 'checkin_too_far' })
    const ok = await m.checkInToMatch(
      t.db,
      member(guest),
      c.id,
      { ...pitch, accuracyM: 12 },
      sink,
      kickoff,
    )
    expect(ok).toMatchObject({ distanceM: 0 })
    await expect(
      m.checkInToMatch(t.db, member(guest), c.id, { ...pitch, accuracyM: 12 }, sink, kickoff),
    ).rejects.toMatchObject({ problemCode: 'already_checked_in' })
    await m.checkInToMatch(t.db, admin(host), c.id, { ...pitch, accuracyM: 5 }, sink, kickoff)
    expect(sink.items).toHaveLength(2)
    expect(sink.items[0]).toMatchObject({
      venueId: c.venue.venueId,
      source: 'player_checkin',
      matchId: c.id,
    })
    // Each side counts only its own players.
    expect((await m.getClubMatch(t.db, member(guest), c.id, kickoff)).myCheckins).toBe(1)
    // A failing sink does not fail the check-in.
    const broken = { record: async () => Promise.reject(new Error('down')) }
    await expect(
      m.checkInToMatch(t.db, admin(guest), c.id, { ...pitch, accuracyM: 5 }, broken, kickoff),
    ).resolves.toMatchObject({ distanceM: 0 })
  })

  test('check-ins reach venue truth as one player_checkin source per match', async () => {
    const c = await confirmedMatch()
    const kickoff = at(KICKOFF_H)
    const sink = venueTruthObservationSink(t.db)
    await m.checkInToMatch(t.db, member(guest), c.id, { ...pitch, accuracyM: 8 }, sink, kickoff)
    await m.checkInToMatch(t.db, admin(host), c.id, { ...pitch, accuracyM: 4 }, sink, kickoff)
    const rows = await t.raw
      .select({
        field: observations.field,
        source: observations.source,
        sourceRef: observations.sourceRef,
        sourceFamily: observations.sourceFamily,
        reporterUserId: observations.reporterUserId,
      })
      .from(observations)
      .where(eq(observations.sourceRef, `match:${c.id}`))
    expect(rows).toHaveLength(2)
    for (const r of rows) {
      expect(r).toMatchObject({
        field: 'location',
        source: 'player_checkin',
        sourceFamily: `player_checkin:match:${c.id}`,
        reporterUserId: null,
      })
    }
  })

  test('a post may only point at a known venue', async () => {
    await expect(
      m.createMatchPost(
        t.db,
        admin(host),
        post({ venueId: '7d0c4bde-3f2a-4c55-9a51-999999999999' }),
        at(0),
      ),
    ).rejects.toMatchObject({ code: 'not_found' })
    const noVenue = await m.createMatchPost(t.db, admin(host), post({ venueId: null }), at(0))
    expect(noVenue.venue.venueId).toBeNull()
  })

  test('check-in is refused before the match is confirmed', async () => {
    const g = await acceptedMatch()
    await expect(
      m.checkInToMatch(
        t.db,
        member(guest),
        g.id,
        { ...pitch, accuracyM: 5 },
        undefined,
        at(KICKOFF_H),
      ),
    ).rejects.toMatchObject({ problemCode: 'match_not_confirmed' })
  })

  test('played: both report the same score, deposits refunded, ratings move', async () => {
    const before = await m.getTeamReputation(t.db, { userId: third.admin }, host.id)
    const c = await confirmedMatch()
    const after = at(KICKOFF_H + 2)
    const score = { outcome: 'played' as const, hostScore: 3, guestScore: 1 }
    await expect(
      m.reportMatchResult(t.db, admin(host), c.id, score, at(KICKOFF_H - 1)),
    ).rejects.toMatchObject({
      problemCode: 'match_not_started',
    })
    const proposed = await m.reportMatchResult(t.db, admin(host), c.id, score, after)
    // A report the other side has not confirmed is no result yet.
    expect((await m.getLatestClubResult(t.db, member(guest)))?.matchId).not.toBe(c.id)
    expect(proposed.result).toMatchObject({
      proposedBy: 'host',
      confirmedAt: null,
      disputed: false,
    })
    await expect(m.reportMatchResult(t.db, admin(host), c.id, score, after)).rejects.toMatchObject({
      problemCode: 'result_already_proposed',
    })
    await expect(m.confirmMatchResult(t.db, admin(host), c.id, after)).rejects.toMatchObject({
      problemCode: 'cannot_confirm_own_result',
    })
    const played = await m.reportMatchResult(t.db, admin(guest), c.id, score, after)
    expect(played.status).toBe('played')
    expect(played.result).toMatchObject({ confirmedBy: 'guest' })
    // Each side reads the same score from its own end.
    expect(await m.getLatestClubResult(t.db, member(host))).toMatchObject({
      matchId: c.id,
      sport: 'football',
      ourName: 'Host FC',
      theirName: 'Guest FC',
      ourScore: 3,
      theirScore: 1,
    })
    expect(await m.getLatestClubResult(t.db, member(guest))).toMatchObject({
      ourName: 'Guest FC',
      theirName: 'Host FC',
      ourScore: 1,
      theirScore: 3,
    })
    expect(played.deposits.map((d) => d.status)).toEqual(['refunded'])
    // The host owes the deposit back (a plain refund), whatever the score.
    expect(played.obligations).toMatchObject([
      { kind: 'refund', reason: 'match_played', amount: 200_000, debtorClubId: host.id },
    ])
    expect(played.feeShares).toEqual({ host: 300_000, guest: 300_000 })

    const rep = await m.getTeamReputation(t.db, { userId: third.admin }, host.id)
    expect(rep.reliability.matches).toBe(before.reliability.matches + 1)
    expect(rep.level.rating).toBeGreaterThan(before.level.rating)
    expect(rep.level.ratedMatches).toBe(before.level.ratedMatches + 1)

    await expect(m.cancelMatch(t.db, admin(host), c.id, after)).rejects.toMatchObject({
      problemCode: 'invalid_transition',
    })
    await expect(m.confirmMatchResult(t.db, admin(guest), c.id, after)).rejects.toMatchObject({
      problemCode: 'match_finished',
    })
  })

  test('fair play: once per side, within the window, feeds the Bayesian score', async () => {
    const c = await confirmedMatch()
    const after = at(KICKOFF_H + 2)
    await expect(
      m.rateOpponent(t.db, admin(host), c.id, { score: 5 }, after),
    ).rejects.toMatchObject({
      problemCode: 'invalid_transition',
    })
    await m.reportMatchResult(
      t.db,
      admin(host),
      c.id,
      { outcome: 'played', hostScore: 0, guestScore: 0 },
      after,
    )
    await m.confirmMatchResult(t.db, admin(guest), c.id, after)
    const before = await m.getTeamReputation(t.db, { userId: host.member }, guest.id)
    const r = await m.rateOpponent(
      t.db,
      admin(host),
      c.id,
      { score: 1, tags: ['late', 'rough_play'] },
      after,
    )
    expect(r).toMatchObject({ score: 1, tags: ['late', 'rough_play'] })
    await expect(
      m.rateOpponent(t.db, admin(host), c.id, { score: 5 }, after),
    ).rejects.toMatchObject({
      problemCode: 'already_rated',
    })
    await expect(
      m.rateOpponent(t.db, admin(guest), c.id, { score: 5 }, at(KICKOFF_H + 24 * 8)),
    ).rejects.toMatchObject({
      problemCode: 'rating_window_closed',
    })
    const rep = await m.getTeamReputation(t.db, { userId: host.member }, guest.id)
    expect(rep.fairPlay.ratings).toBe(before.fairPlay.ratings + 1)
    expect(rep.fairPlay.score).toBeLessThan(before.fairPlay.score)
    expect(rep.fairPlay.lowSample).toBe(true)
  })
})

describe('unhappy endings', () => {
  test('no-show: unanswered report auto-confirms after 48h; the absent side forfeits', async () => {
    const before = await m.getTeamReputation(t.db, { userId: host.admin }, guest.id)
    const c = await confirmedMatch()
    const after = at(KICKOFF_H + 2)
    await m.reportMatchResult(t.db, admin(host), c.id, { outcome: 'no_show_guest' }, after)
    expect((await m.getClubMatch(t.db, admin(guest), c.id, at(KICKOFF_H + 49))).status).toBe(
      'confirmed',
    )
    const final = await m.getClubMatch(t.db, admin(guest), c.id, at(KICKOFF_H + 50))
    expect(final.status).toBe('no_show_guest')
    expect(final.result).toMatchObject({ confirmedBy: 'auto' })
    expect(final.deposits.map((d) => d.status)).toEqual(['forfeited'])
    expect(final.obligations).toEqual([]) // the host keeps the deposit
    const rep = await m.getTeamReputation(t.db, { userId: host.admin }, guest.id)
    expect(rep.reliability.noShows).toBe(before.reliability.noShows + 1)
    expect(rep.reliability.noShowRate).toBeGreaterThan(0)
    // The absent side cannot rate; the present side can.
    await expect(
      m.rateOpponent(t.db, admin(guest), c.id, { score: 5 }, at(KICKOFF_H + 50)),
    ).rejects.toMatchObject({
      problemCode: 'invalid_transition',
    })
    await m.rateOpponent(t.db, admin(host), c.id, { score: 2 }, at(KICKOFF_H + 50))
  })

  test('a counter-report disputes the result: no auto-confirm, the other side may still confirm', async () => {
    const c = await confirmedMatch()
    const after = at(KICKOFF_H + 2)
    await m.reportMatchResult(t.db, admin(host), c.id, { outcome: 'no_show_guest' }, after)
    const disputed = await m.reportMatchResult(
      t.db,
      admin(guest),
      c.id,
      { outcome: 'played', hostScore: 2, guestScore: 2 },
      after,
    )
    expect(disputed.result).toMatchObject({ proposedBy: 'guest', disputed: true })
    expect((await m.getClubMatch(t.db, admin(host), c.id, at(KICKOFF_H + 500))).status).toBe(
      'confirmed',
    )
    const done = await m.confirmMatchResult(t.db, admin(host), c.id, at(KICKOFF_H + 500))
    expect(done.status).toBe('played')
  })

  test('late cancel by the guest: the host keeps the deposit', async () => {
    const before = await m.getTeamReputation(t.db, { userId: host.admin }, guest.id)
    const c = await confirmedMatch()
    const cancelled = await m.cancelMatch(t.db, admin(guest), c.id, at(KICKOFF_H - 10))
    expect(cancelled.status).toBe('cancelled_by_guest')
    expect(cancelled.deposits.map((d) => d.status)).toEqual(['forfeited'])
    expect(cancelled.obligations).toEqual([])
    const rep = await m.getTeamReputation(t.db, { userId: host.admin }, guest.id)
    expect(rep.reliability.lateCancels).toBe(before.reliability.lateCancels + 1)
  })

  test('early cancel by the host refunds everyone; a draft cancel needs no guest', async () => {
    const c = await confirmedMatch()
    const cancelled = await m.cancelMatch(t.db, admin(host), c.id, at(10))
    expect(cancelled.status).toBe('cancelled_by_host')
    expect(cancelled.deposits.every((d) => d.status === 'refunded')).toBe(true)
    expect(cancelled.obligations).toMatchObject([
      { kind: 'refund', reason: 'cancelled_in_time', amount: 200_000 },
    ])
    const draft = await m.createMatchPost(t.db, admin(host), post(), at(0))
    expect((await m.cancelMatch(t.db, admin(host), draft.id, at(0))).status).toBe(
      'cancelled_by_host',
    )
    await expect(m.cancelMatch(t.db, member(host), c.id, at(10))).rejects.toMatchObject({
      code: 'forbidden',
    })
  })

  test('history: past matches are listed separately', async () => {
    const active = await m.listClubMatches(t.db, member(host), 'active', at(3))
    const past = await m.listClubMatches(t.db, member(host), 'past', at(3))
    expect(
      active.every((x) => ['draft', 'open', 'pending_deposit', 'confirmed'].includes(x.status)),
    ).toBe(true)
    expect(past.length).toBeGreaterThan(0)
    expect(
      past.every((x) => !['draft', 'open', 'pending_deposit', 'confirmed'].includes(x.status)),
    ).toBe(true)
  })

  test('reputation of an unknown club is not found', async () => {
    await expect(
      m.getTeamReputation(t.db, { userId: host.admin }, '00000000-0000-4000-8000-000000000009'),
    ).rejects.toMatchObject({ code: 'not_found' })
    const fresh = await m.getTeamReputation(t.db, { userId: host.admin }, third.id)
    expect(fresh).toMatchObject({
      reliability: { matches: 0, noShowRate: null, lowSample: true },
      fairPlay: { score: 4, ratings: 0 },
      level: { rating: 1500, band: 3, provisional: true },
    })
  })
})
