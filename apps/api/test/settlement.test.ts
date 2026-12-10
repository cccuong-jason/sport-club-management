import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  MatchEventList,
  MatchView,
  Problem,
  SettlementObligationList,
  SettlementObligationView,
  TeamReputation,
  buildOpenApiDocument,
  settlementRoutes,
} from '@scm/contract'
import { schema, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { internalAuthFromTokens } from '../src/internal-auth'

/*
 * Settlement API end to end on PGlite (real migrations and RLS): obligations,
 * disputes, waivers, the event log and the operator route. A fake
 * authenticator maps "Bearer user:<id>" to that user.
 */

let db: Database
const T0 = new Date('2027-08-01T00:00:00Z')
const H = 3_600_000
let clock = T0
const at = (h: number) => new Date(T0.getTime() + h * H)
const OPERATOR_TOKEN = 'operator-token-'.padEnd(40, 'x')
const SERVICE_TOKEN = 'service-token-'.padEnd(40, 'y')
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
let app: ReturnType<typeof createApp>

type Club = { id: string; admin: string; member: string }
let host: Club
let guest: Club
let outsider: Club

let phoneSeq = 0

async function seedClub(name: string): Promise<Club> {
  const [admin, member] = await db
    .insert(schema.users)
    .values([
      // Admins commit to deposits, which needs a verified phone (ADR 0041).
      {
        name: `${name} admin`,
        email: `${name}.admin@example.test`,
        phoneNumber: `+8490${String(++phoneSeq).padStart(7, '0')}`,
        phoneVerifiedAt: new Date(0),
      },
      { name: `${name} member`, email: `${name}.member@example.test` },
    ])
    .returning({ id: schema.users.id })
  const [club] = await db
    .insert(schema.clubs)
    .values({
      name: `${name} FC`,
      sport: 'football',
      inviteCode: `INV${name.toUpperCase()}`,
      createdBy: admin!.id,
    })
    .returning({ id: schema.clubs.id })
  await db.insert(schema.clubMembers).values([
    { clubId: club!.id, userId: admin!.id, role: 'admin', status: 'active' },
    { clubId: club!.id, userId: member!.id, role: 'member', status: 'active' },
  ])
  return { id: club!.id, admin: admin!.id, member: member!.id }
}

function call(method: string, path: string, user?: string, body?: unknown, bearer?: string) {
  const headers: Record<string, string> = {}
  if (user) headers.authorization = `Bearer user:${user}`
  if (bearer) headers.authorization = `Bearer ${bearer}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  return app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function ok<T>(res: Response, parse: { parse: (v: unknown) => T }, status = 200) {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  return parse.parse(JSON.parse(text))
}

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const p = Problem.parse(await res.json())
  expect(p.code).toBe(code)
  return p
}

const kickoff = at(100)
const postBody = {
  venueName: 'Pitch 3',
  startsAt: kickoff.toISOString(),
  endsAt: new Date(kickoff.getTime() + 1.5 * H).toISOString(),
  pitchType: 'five_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: 250_000,
  visibility: 'unlisted',
}

const base = (c: Club) => `/v1/clubs/${c.id}`

/** A confirmed match (guest deposit confirmed by the host), through the API. */
async function confirmedMatch() {
  clock = at(0)
  const draft = await ok(
    await call('POST', `${base(host)}/matches`, host.admin, postBody),
    MatchView,
    201,
  )
  await ok(await call('POST', `${base(host)}/matches/${draft.id}/open`, host.admin), MatchView)
  clock = at(1)
  const g = await ok(
    await call('POST', `${base(guest)}/match-acceptances`, guest.admin, {
      shareToken: draft.shareToken,
    }),
    MatchView,
  )
  clock = at(2)
  await ok(
    await call(
      'POST',
      `${base(host)}/matches/${g.id}/deposits/${g.deposits[0]!.id}/received`,
      host.admin,
    ),
    MatchView,
  )
  return g.id
}

/** A match the host cancelled late: the host owes a double refund. */
async function hostLateCancel(reason?: string) {
  const id = await confirmedMatch()
  clock = at(99)
  const view = await ok(
    await call(
      'POST',
      `${base(host)}/matches/${id}/cancel`,
      host.admin,
      reason ? { reason } : undefined,
    ),
    MatchView,
  )
  return { id, view, obligation: view.obligations[0]! }
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  host = await seedClub('host')
  guest = await seedClub('guest')
  outsider = await seedClub('outsider')
  app = createApp({
    db,
    auth,
    now: () => clock,
    internalAuth: internalAuthFromTokens([
      { token: OPERATOR_TOKEN, principal: { kind: 'operator', id: 'ops-1' } },
      { token: SERVICE_TOKEN, principal: { kind: 'service', id: 'ingest' } },
    ]),
  })
  for (const [c, n] of [
    [host, '11110000'],
    [guest, '22220000'],
    [outsider, '33330000'],
  ] as const) {
    await ok(
      await call('PUT', `${base(c)}/payment-account`, c.admin, {
        bankBin: '970436',
        accountNumber: n,
        accountName: 'CLUB ADMIN',
      }),
      { parse: (v) => v },
    )
  }
}, 180_000)

afterAll(async () => {
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
})

describe('contract', () => {
  test('every settlement route is in the OpenAPI document; the cancel body is optional', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' }) as {
      paths: Record<string, Record<string, { requestBody?: { required: boolean } }>>
    }
    for (const r of Object.values(settlementRoutes)) {
      expect(doc.paths[r.path]?.[r.method], r.operationId).toBeDefined()
    }
    expect(
      doc.paths['/v1/clubs/{clubId}/matches/{matchId}/cancel']!.post!.requestBody,
    ).toMatchObject({
      required: false,
    })
    expect(
      doc.paths['/v1/clubs/{clubId}/obligations/{obligationId}/dispute']!.post!.requestBody,
    ).toMatchObject({ required: true })
  })
})

describe('obligations', () => {
  test('played: the host owes a refund; mark paid, confirm, replays are idempotent', async () => {
    const id = await confirmedMatch()
    clock = at(102)
    const score = { outcome: 'played', hostScore: 0, guestScore: 5 }
    await ok(await call('POST', `${base(host)}/matches/${id}/result`, host.admin, score), MatchView)
    const played = await ok(
      await call('POST', `${base(guest)}/matches/${id}/result`, guest.admin, score),
      MatchView,
    )
    expect(played.status).toBe('played')
    const o = played.obligations[0]!
    expect(o).toMatchObject({
      kind: 'refund',
      reason: 'match_played',
      amount: 250_000,
      viewerRole: 'creditor',
      status: 'pending',
      vietQr: null, // the creditor does not pay
    })
    expect(o.referenceCode).toMatch(/^RF[0-9A-Z]{9}$/)

    // The debtor's admins get the creditor's account and a VietQR; members get neither.
    const asDebtor = await ok(
      await call('GET', `${base(host)}/obligations/${o.id}`, host.admin),
      SettlementObligationView,
    )
    expect(asDebtor).toMatchObject({
      viewerRole: 'debtor',
      creditorAccount: { accountNumber: '22220000' },
    })
    expect(asDebtor.vietQr).toContain('22220000')
    const asMember = await ok(
      await call('GET', `${base(host)}/obligations/${o.id}`, host.member),
      SettlementObligationView,
    )
    expect(asMember).toMatchObject({ creditorAccount: null, vietQr: null })

    // Wrong side: problem codes.
    await problem(
      await call('POST', `${base(guest)}/obligations/${o.id}/mark-paid`, guest.admin, {}),
      403,
      'not_obligation_debtor',
    )
    await problem(
      await call('POST', `${base(host)}/obligations/${o.id}/confirm-receipt`, host.admin),
      403,
      'not_obligation_creditor',
    )
    await problem(
      await call('POST', `${base(host)}/obligations/${o.id}/mark-paid`, host.member, {}),
      403,
      'forbidden',
    )
    await problem(
      await call('POST', `${base(host)}/obligations/${o.id}/mark-paid`, host.admin, {
        bankReference: 'no emoji 🙂',
      }),
      400,
      'validation_failed',
    )
    await problem(
      await call('POST', `${base(host)}/obligations/${o.id}/mark-paid`, host.admin, '{'),
      400,
      'bad_request',
    )

    clock = at(110)
    const marked = await ok(
      await call('POST', `${base(host)}/obligations/${o.id}/mark-paid`, host.admin, {
        bankReference: 'FT27001',
      }),
      SettlementObligationView,
    )
    const replay = await ok(
      await call('POST', `${base(host)}/obligations/${o.id}/mark-paid`, host.admin, {
        bankReference: 'FT27001',
      }),
      SettlementObligationView,
    )
    expect(replay.version).toBe(marked.version)
    const confirmed = await ok(
      await call('POST', `${base(guest)}/obligations/${o.id}/confirm-receipt`, guest.admin),
      SettlementObligationView,
    )
    expect(confirmed).toMatchObject({ status: 'paid_confirmed', settledLate: false })
    const again = await ok(
      await call('POST', `${base(guest)}/obligations/${o.id}/confirm-receipt`, guest.admin),
      SettlementObligationView,
    )
    expect(again.version).toBe(confirmed.version)
    await problem(
      await call('POST', `${base(host)}/obligations/${o.id}/mark-paid`, host.admin, {}),
      409,
      'obligation_not_pending',
    )
    await problem(
      await call('POST', `${base(guest)}/obligations/${o.id}/write-off`, guest.admin),
      409,
      'obligation_not_pending',
    )

    // One event per real change, none for the replays.
    const events = await ok(
      await call('GET', `${base(guest)}/matches/${id}/events`, guest.member),
      MatchEventList,
    )
    expect(events.items.map((e) => e.code)).toEqual([
      'settlement_obligation_created',
      'settlement_obligation_marked_paid',
      'settlement_receipt_confirmed',
    ])
    expect(events.items[1]).toMatchObject({ actor: 'host', params: { bankReference: 'FT27001' } })

    const list = await ok(
      await call('GET', `${base(host)}/obligations?role=debtor&status=paid_confirmed`, host.admin),
      SettlementObligationList,
    )
    expect(list.items.map((x) => x.id)).toContain(o.id)
    const owed = await ok(
      await call('GET', `${base(host)}/obligations?role=creditor`, host.admin),
      SettlementObligationList,
    )
    expect(owed.items.map((x) => x.id)).not.toContain(o.id)
    await problem(
      await call('GET', `${base(host)}/obligations?status=nope`, host.admin),
      400,
      'validation_failed',
    )
  })

  test('auth and tenancy: 401 without a token, 404 for another club', async () => {
    const { obligation, id } = await hostLateCancel()
    await problem(await call('GET', `${base(host)}/obligations`), 401, 'unauthenticated')
    await problem(
      await call('GET', `${base(outsider)}/obligations/${obligation.id}`, outsider.admin),
      404,
      'not_found',
    )
    // Naming a club the caller is not a member of.
    await problem(
      await call('GET', `${base(host)}/obligations/${obligation.id}`, outsider.admin),
      404,
      'not_found',
    )
    await problem(
      await call(
        'POST',
        `${base(outsider)}/obligations/${obligation.id}/write-off`,
        outsider.admin,
      ),
      404,
      'not_found',
    )
    await problem(
      await call('GET', `${base(outsider)}/matches/${id}/events`, outsider.admin),
      404,
      'not_found',
    )
    await problem(
      await call('GET', `${base(host)}/obligations/not-a-uuid`, host.admin),
      400,
      'validation_failed',
    )
  })

  test('disputes: reason rules, freeze, concession, operator', async () => {
    const { obligation: o } = await hostLateCancel()
    expect(o).toMatchObject({ kind: 'double_refund', amount: 500_000, reason: 'host_late_cancel' })
    const path = `${base(host)}/obligations/${o.id}`
    await problem(
      await call('POST', `${path}/dispute`, host.admin, { reason: 'not_received' }),
      403,
      'dispute_reason_not_allowed',
    )
    await problem(
      await call('POST', `${path}/dispute`, host.admin, { reason: 'because' }),
      400,
      'validation_failed',
    )
    await problem(
      await call('POST', `${path}/dispute/resolve`, host.admin, { outcome: 'unpaid' }),
      409,
      'obligation_not_disputed',
    )
    const disputed = await ok(
      await call('POST', `${path}/dispute`, host.admin, { reason: 'outcome_contested' }),
      SettlementObligationView,
    )
    expect(disputed).toMatchObject({
      status: 'disputed',
      dispute: { reason: 'outcome_contested', openedBy: 'debtor' },
    })
    const replay = await ok(
      await call('POST', `${path}/dispute`, host.admin, { reason: 'outcome_contested' }),
      SettlementObligationView,
    )
    expect(replay.version).toBe(disputed.version)
    // The debtor cannot rule in its own favour.
    await problem(
      await call('POST', `${path}/dispute/resolve`, host.admin, { outcome: 'written_off' }),
      403,
      'resolution_not_allowed',
    )

    // Operator route: token checks, then the decision.
    const internal = `/internal/obligations/${o.id}/resolve`
    await problem(
      await call('POST', internal, undefined, { outcome: 'unpaid' }),
      401,
      'unauthenticated',
    )
    await problem(
      await call('POST', internal, undefined, { outcome: 'unpaid' }, SERVICE_TOKEN),
      403,
      'forbidden',
    )
    await problem(
      await call('POST', internal, undefined, { outcome: 'sideways' }, OPERATOR_TOKEN),
      400,
      'validation_failed',
    )
    await problem(
      await call(
        'POST',
        '/internal/obligations/00000000-0000-7000-8000-000000000000/resolve',
        undefined,
        { outcome: 'unpaid' },
        OPERATOR_TOKEN,
      ),
      404,
      'not_found',
    )
    const ruled = await call('POST', internal, undefined, { outcome: 'unpaid' }, OPERATOR_TOKEN)
    expect(ruled.status).toBe(200)
    expect(await ruled.json()).toMatchObject({ id: o.id, status: 'pending' })
    await problem(
      await call('POST', internal, undefined, { outcome: 'paid' }, OPERATOR_TOKEN),
      409,
      'obligation_not_disputed',
    )
    const after = await ok(await call('GET', path, host.admin), SettlementObligationView)
    expect(after).toMatchObject({ resolution: 'unpaid', resolvedBy: 'operator', status: 'pending' })

    // The creditor forgives it.
    const forgiven = await ok(
      await call('POST', `${base(guest)}/obligations/${o.id}/write-off`, guest.admin),
      SettlementObligationView,
    )
    expect(forgiven).toMatchObject({ status: 'written_off', resolvedBy: 'creditor' })
  })
})

describe('waivers', () => {
  test('a weather cancel proposes the no-fault settlement; the guest accepts: plain refund', async () => {
    const { id, view } = await hostLateCancel('weather')
    expect(view).toMatchObject({
      status: 'cancelled_by_host',
      cancelReason: 'weather',
      waiver: { status: 'proposed', proposedBy: 'host', reason: 'weather' },
    })
    await problem(
      await call('POST', `${base(host)}/matches/${id}/waiver/answer`, host.admin, { accept: true }),
      403,
      'cannot_answer_own_waiver',
    )
    await problem(
      await call('POST', `${base(guest)}/matches/${id}/waiver`, guest.admin, {
        reason: 'mutual_agreement',
      }),
      409,
      'waiver_already_proposed',
    )
    const accepted = await ok(
      await call('POST', `${base(guest)}/matches/${id}/waiver/answer`, guest.admin, {
        accept: true,
      }),
      MatchView,
    )
    expect(accepted.waiver).toMatchObject({ status: 'accepted' })
    const byStatus = accepted.obligations.map((o) => [o.kind, o.status, o.amount])
    expect(byStatus).toEqual([
      ['double_refund', 'written_off', 500_000],
      ['refund', 'pending', 250_000],
    ])
    const replay = await ok(
      await call('POST', `${base(guest)}/matches/${id}/waiver/answer`, guest.admin, {
        accept: true,
      }),
      MatchView,
    )
    expect(replay.obligations).toHaveLength(2)
    await problem(
      await call('POST', `${base(host)}/matches/${id}/waiver`, host.admin, {
        reason: 'mutual_agreement',
      }),
      409,
      'no_penalty_to_waive',
    )
    const codes = (
      await ok(await call('GET', `${base(host)}/matches/${id}/events`, host.admin), MatchEventList)
    ).items.map((e) => e.code)
    expect(codes).toEqual([
      'settlement_obligation_created',
      'settlement_waiver_proposed',
      'settlement_waiver_accepted',
      'settlement_obligation_written_off',
      'settlement_obligation_created',
    ])
  })

  test('declined, then nothing to answer; a match without a penalty cannot be waived', async () => {
    const { id } = await hostLateCancel()
    await ok(
      await call('POST', `${base(guest)}/matches/${id}/waiver`, guest.admin, {
        reason: 'mutual_agreement',
      }),
      MatchView,
    )
    const declined = await ok(
      await call('POST', `${base(host)}/matches/${id}/waiver/answer`, host.admin, {
        accept: false,
      }),
      MatchView,
    )
    expect(declined.waiver).toMatchObject({ status: 'declined' })
    expect(declined.obligations.map((o) => o.status)).toEqual(['pending'])
    await problem(
      await call('POST', `${base(host)}/matches/${id}/waiver/answer`, host.admin, { accept: true }),
      409,
      'no_waiver_to_answer',
    )
    const fresh = await confirmedMatch()
    await problem(
      await call('POST', `${base(host)}/matches/${fresh}/waiver`, host.admin, {
        reason: 'weather',
      }),
      409,
      'no_penalty_to_waive',
    )
    await problem(
      await call('POST', `${base(host)}/matches/${fresh}/cancel`, host.admin, '{nope'),
      400,
      'bad_request',
    )
    await problem(
      await call('POST', `${base(host)}/matches/${fresh}/cancel`, host.admin, { reason: 'rain' }),
      400,
      'validation_failed',
    )
  })

  test('team reputation shows the settlement record', async () => {
    const rep = await ok(
      await call('GET', `/v1/teams/${host.id}/reputation`, outsider.member),
      TeamReputation,
    )
    expect(rep.settlement).toMatchObject({ flagged: false })
    expect(rep.settlement.settled).toBeGreaterThanOrEqual(1)
  })
})
