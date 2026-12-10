import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  MatchView,
  Problem,
  ResultDisputeList,
  ResultDisputeOperatorView,
  ResultDisputeView,
  buildOpenApiDocument,
  resultDisputeRoutes,
} from '@scm/contract'
import { createConfigReader, publishConfig, schema, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { internalAuthFromTokens } from '../src/internal-auth'

/*
 * Disputed results over HTTP (ADR 0041) on PGlite: the clubs' read and appeal, the
 * operators' queue, detail and decision, every problem code. A fake authenticator maps
 * "Bearer user:<id>" to that user; operators use internal tokens.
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

/** A confirmed match the clubs report differently: an open result dispute. */
async function disputedMatch() {
  const id = await confirmedMatch()
  clock = at(103)
  await ok(
    await call('POST', `${base(host)}/matches/${id}/result`, host.admin, {
      outcome: 'played',
      hostScore: 2,
      guestScore: 0,
    }),
    MatchView,
  )
  clock = at(104)
  await ok(
    await call('POST', `${base(guest)}/matches/${id}/result`, guest.admin, {
      outcome: 'played',
      hostScore: 0,
      guestScore: 2,
    }),
    MatchView,
  )
  const v = await ok(
    await call('GET', `${base(host)}/matches/${id}/result-dispute`, host.member),
    ResultDisputeView,
  )
  return { matchId: id, disputeId: v.id }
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
    // No cache, so a published config version applies to the next request.
    config: createConfigReader(db, { ttlMs: 0 }),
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
  test('every dispute route is in the OpenAPI document', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' }) as {
      paths: Record<string, unknown>
    }
    for (const r of Object.values(resultDisputeRoutes)) expect(doc.paths[r.path]).toBeDefined()
  })
})

const op = (path: string, method = 'GET', body?: unknown, token = OPERATOR_TOKEN) =>
  call(method, path, undefined, body, token)

describe('clubs', () => {
  test('read: members of either side; 401 without a token; 404 for anyone else', async () => {
    const { matchId, disputeId } = await disputedMatch()
    const v = await ok(
      await call('GET', `${base(guest)}/matches/${matchId}/result-dispute`, guest.member),
      ResultDisputeView,
    )
    expect(v).toMatchObject({
      id: disputeId,
      status: 'open',
      viewerSide: 'guest',
      canAppeal: false,
    })
    await problem(
      await call('GET', `${base(guest)}/matches/${matchId}/result-dispute`),
      401,
      'unauthenticated',
    )
    await problem(
      await call('GET', `${base(outsider)}/matches/${matchId}/result-dispute`, outsider.admin),
      404,
      'not_found',
    )
    // Someone else's club in the path.
    await problem(
      await call('GET', `${base(host)}/matches/${matchId}/result-dispute`, outsider.admin),
      404,
      'not_found',
    )
    await problem(
      await call('GET', `${base(host)}/matches/not-a-uuid/result-dispute`, host.admin),
      400,
      'validation_failed',
    )
  })

  test('appeal: admins once, inside the window; every refusal has its code', async () => {
    const { matchId, disputeId } = await disputedMatch()
    const appealPath = (c: Club) => `${base(c)}/matches/${matchId}/result-dispute/appeal`
    // Nothing decided yet.
    await problem(
      await call('POST', appealPath(guest), guest.admin, { reason: 'other' }),
      409,
      'appeal_not_allowed',
    )
    clock = at(105)
    await ok(
      await op(`/internal/result-disputes/${disputeId}/decide`, 'POST', {
        verdict: 'result',
        outcome: 'played',
        hostScore: 2,
        guestScore: 0,
        reason: 'checkin_evidence',
      }),
      ResultDisputeOperatorView,
    )
    await problem(
      await call('POST', appealPath(guest), guest.admin, { reason: 'because' }),
      400,
      'validation_failed',
    )
    await problem(
      await call('POST', appealPath(guest), guest.admin, 'not json'),
      400,
      'bad_request',
    )
    await problem(
      await call('POST', appealPath(guest), guest.member, { reason: 'other' }),
      403,
      'forbidden',
    )
    await problem(
      await call('POST', appealPath(guest), undefined, { reason: 'other' }),
      401,
      'unauthenticated',
    )
    // Clubs cannot change the result under review.
    await problem(
      await call('POST', `${base(host)}/matches/${matchId}/result/confirm`, host.admin),
      409,
      'result_under_review',
    )
    const a = await ok(
      await call('POST', appealPath(guest), guest.admin, { reason: 'new_evidence' }),
      ResultDisputeView,
    )
    expect(a).toMatchObject({
      status: 'appealed',
      appeal: { side: 'guest', reason: 'new_evidence' },
    })
    expect(
      (
        await ok(
          await call('POST', appealPath(guest), guest.admin, { reason: 'other' }),
          ResultDisputeView,
        )
      ).version,
    ).toBe(a.version)
    await problem(
      await call('POST', appealPath(host), host.admin, { reason: 'other' }),
      409,
      'appeal_not_allowed',
    )
  })

  test('too late to appeal', async () => {
    const { matchId, disputeId } = await disputedMatch()
    clock = at(105)
    await ok(
      await op(`/internal/result-disputes/${disputeId}/decide`, 'POST', {
        verdict: 'void',
        reason: 'insufficient_evidence',
      }),
      ResultDisputeOperatorView,
    )
    clock = at(105 + 72)
    await problem(
      await call('POST', `${base(host)}/matches/${matchId}/result-dispute/appeal`, host.admin, {
        reason: 'other',
      }),
      409,
      'appeal_window_closed',
    )
    const m = await ok(await call('GET', `${base(host)}/matches/${matchId}`, host.admin), MatchView)
    expect(m.status).toBe('voided')
    expect(m.obligations.map((o) => o.reason)).toEqual(['result_voided'])
  })
})

describe('operators', () => {
  test('tokens: 401 without one, 403 for the service role', async () => {
    await problem(await call('GET', '/internal/result-disputes'), 401, 'unauthenticated')
    await problem(
      await op('/internal/result-disputes', 'GET', undefined, SERVICE_TOKEN),
      403,
      'forbidden',
    )
    await problem(
      await call('GET', '/internal/result-disputes', host.admin),
      401,
      'unauthenticated',
    )
  })

  test('queue, detail, decide; replays and conflicts', async () => {
    const { matchId, disputeId } = await disputedMatch()
    const list = await ok(await op('/internal/result-disputes'), ResultDisputeList)
    expect(list.items.map((i) => i.id)).toContain(disputeId)
    const one = await ok(
      await op('/internal/result-disputes?status=open&limit=1'),
      ResultDisputeList,
    )
    expect(one.items).toHaveLength(1)
    await problem(await op('/internal/result-disputes?limit=0'), 400, 'validation_failed')
    await problem(await op('/internal/result-disputes?status=maybe'), 400, 'validation_failed')

    const detail = await ok(
      await op(`/internal/result-disputes/${disputeId}`),
      ResultDisputeOperatorView,
    )
    expect(detail).toMatchObject({
      matchId,
      claims: { host: { hostScore: 2, guestScore: 0 }, guest: { hostScore: 0, guestScore: 2 } },
      match: { hostClubName: 'host FC', guestClubName: 'guest FC', depositAmount: 250_000 },
      evidence: { host: { players: 0 }, guest: { players: 0 } },
    })
    await problem(
      await op('/internal/result-disputes/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'),
      404,
      'not_found',
    )
    await problem(await op('/internal/result-disputes/nope'), 400, 'validation_failed')

    const decide = (b: unknown) => op(`/internal/result-disputes/${disputeId}/decide`, 'POST', b)
    await problem(
      await decide({ verdict: 'void', reason: 'checkin_evidence' }),
      400,
      'validation_failed',
    )
    await problem(
      await decide({ verdict: 'result', outcome: 'played', hostScore: 1, reason: 'other' }),
      400,
      'validation_failed',
    )
    await problem(await decide('{'), 400, 'bad_request')
    clock = at(105)
    const d = await ok(
      await decide({
        verdict: 'result',
        outcome: 'no_show_guest',
        reason: 'party_admission',
        note: 'Guest admitted it',
      }),
      ResultDisputeOperatorView,
    )
    expect(d).toMatchObject({
      status: 'decided',
      decisions: [{ operatorId: 'ops-1', note: 'Guest admitted it' }],
    })
    expect(
      (
        await ok(
          await decide({ verdict: 'result', outcome: 'no_show_guest', reason: 'party_admission' }),
          ResultDisputeOperatorView,
        )
      ).version,
    ).toBe(d.version)
    await problem(
      await decide({ verdict: 'void', reason: 'other' }),
      409,
      'dispute_already_decided',
    )
  })

  test('a settled dispute cannot be decided', async () => {
    const { matchId, disputeId } = await disputedMatch()
    clock = at(105)
    await ok(
      await call('POST', `${base(host)}/matches/${matchId}/result/confirm`, host.admin),
      MatchView,
    )
    await problem(
      await op(`/internal/result-disputes/${disputeId}/decide`, 'POST', {
        verdict: 'void',
        reason: 'other',
      }),
      409,
      'dispute_not_open',
    )
  })

  test('the appeal window comes from the config store at decision time (ADR 0044)', async () => {
    const { matchId, disputeId } = await disputedMatch()
    const admin = { kind: 'cli', name: 'test', role: 'admin' } as const
    const v = await publishConfig(db, admin, 'result_disputes', {
      document: { appealWindowHours: 2 },
      baseVersion: 0,
    })
    clock = at(105)
    await ok(
      await op(`/internal/result-disputes/${disputeId}/decide`, 'POST', {
        verdict: 'void',
        reason: 'insufficient_evidence',
      }),
      ResultDisputeOperatorView,
    )
    // Three hours later: inside the default 72 h, outside the published 2 h.
    clock = at(105 + 3)
    await problem(
      await call('POST', `${base(host)}/matches/${matchId}/result-dispute/appeal`, host.admin, {
        reason: 'other',
      }),
      409,
      'appeal_window_closed',
    )
    await publishConfig(db, admin, 'result_disputes', {
      document: { appealWindowHours: 72 },
      baseVersion: v.version,
    })
  })
})
