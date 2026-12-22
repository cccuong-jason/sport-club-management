import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  CheckinView,
  DepositList,
  MatchAttendanceSheet,
  MatchList,
  MatchPostList,
  MatchPostPublic,
  MatchView,
  PaymentAccountView,
  Problem,
  TeamReputation,
  WebhookKeyIssued,
  buildOpenApiDocument,
  matchRoutes,
} from '@scm/contract'
import {
  createConfigReader,
  DEFAULT_PHONE_VERIFICATION_CONFIG,
  InMemoryVenueObservationSink,
  publishConfig,
  schema,
  venueSchema,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'

/*
 * The matches API end to end on PGlite (real migrations and RLS). A fake
 * authenticator maps "Bearer user:<id>" to that user.
 */

let db: Database
const T0 = new Date('2027-06-01T00:00:00Z')
let clock = T0
const H = 3_600_000
const sink = new InMemoryVenueObservationSink()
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

function call(
  method: string,
  path: string,
  user?: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return app.request(path, {
    method,
    headers: {
      ...(user ? { authorization: `Bearer user:${user}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const p = Problem.parse(await res.json())
  expect(p.code).toBe(code)
  return p
}

const pitch = { lat: 10.7769, lng: 106.7009 }
const kickoff = new Date(T0.getTime() + 100 * H)
const postBody = {
  venueName: 'Pitch 5',
  venueId: '7d0c4bde-3f2a-4c55-9a51-333333333333',
  venueLocation: pitch,
  startsAt: kickoff.toISOString(),
  endsAt: new Date(kickoff.getTime() + 1.5 * H).toISOString(),
  pitchType: 'five_a_side',
  levelMin: 2,
  levelMax: 4,
  // Fixed shares agreed before the match; the result never moves them (ADR 0031).
  feeSplit: 'custom',
  customFeeShares: { host: 350_000, guest: 150_000 },
  pitchFee: 500_000,
  depositAmount: 150_000,
  visibility: 'public',
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  host = await seedClub('host')
  guest = await seedClub('guest')
  outsider = await seedClub('outsider')
  await db
    .insert(venueSchema.venues)
    .values({ id: postBody.venueId, slug: 'pitch-5', displayName: postBody.venueName })
  app = createApp({
    db,
    auth,
    venueSink: sink,
    now: () => clock,
    // No cache: a published config version applies to the next request (ADR 0044).
    config: createConfigReader(db, { ttlMs: 0 }),
  })
  // PGlite with PostGIS and every migration: slow on shared CI runners (venues.test.ts too).
}, 180_000)

afterAll(async () => {
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
})

describe('auth and tenancy', () => {
  test('no or bad token: 401 unauthenticated', async () => {
    await problem(await call('GET', `/v1/clubs/${host.id}/matches`), 401, 'unauthenticated')
    await problem(
      await call('GET', `/v1/clubs/${host.id}/matches`, undefined, undefined, {
        authorization: 'Bearer nope',
      }),
      401,
      'unauthenticated',
    )
    await problem(await call('GET', `/v1/teams/${host.id}/reputation`), 401, 'unauthenticated')
  })

  test("another club's path: 404 not_found", async () => {
    await problem(await call('GET', `/v1/clubs/${host.id}/matches`, guest.admin), 404, 'not_found')
    await problem(
      await call('PUT', `/v1/clubs/${host.id}/payment-account`, guest.admin, {}),
      404,
      'not_found',
    )
  })

  test('malformed ids and bodies: 400', async () => {
    await problem(
      await call('GET', `/v1/clubs/not-a-uuid/matches`, host.admin),
      400,
      'validation_failed',
    )
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, '{oops'),
      400,
      'bad_request',
    )
    const p = await problem(
      await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, {
        ...postBody,
        levelMin: 5,
        levelMax: 1,
      }),
      400,
      'validation_failed',
    )
    expect(p.errors?.[0]?.path).toBe('levelMax')
  })

  test('a result-based split is gone; custom shares must be given and add up', async () => {
    const post = (body: Record<string, unknown>) =>
      call('POST', `/v1/clubs/${host.id}/matches`, host.admin, body)
    const loser = await problem(
      await post({ ...postBody, feeSplit: 'loser_pays', customFeeShares: undefined }),
      400,
      'validation_failed',
    )
    expect(loser.errors?.[0]?.path).toBe('feeSplit')
    const missing = await problem(
      await post({ ...postBody, customFeeShares: undefined }),
      400,
      'validation_failed',
    )
    expect(missing.errors?.[0]?.path).toBe('customFeeShares')
    await problem(
      await post({ ...postBody, customFeeShares: { host: 400_000, guest: 150_000 } }),
      400,
      'validation_failed',
    )
    await problem(await post({ ...postBody, feeSplit: 'host_pays' }), 400, 'validation_failed')
  })

  test('members are not admins: 403 forbidden', async () => {
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches`, host.member, postBody),
      403,
      'forbidden',
    )
  })
})

describe('the match flow over HTTP', () => {
  let matchId = ''
  let shareToken = ''

  test('payment account, create, open', async () => {
    await problem(
      await call('GET', `/v1/clubs/${host.id}/payment-account`, host.admin),
      404,
      'not_found',
    )
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, postBody),
      409,
      'payment_account_required',
    )
    const acct = await call('PUT', `/v1/clubs/${host.id}/payment-account`, host.admin, {
      bankBin: '970436',
      accountNumber: '0011001234567',
      accountName: 'HOST CAPTAIN',
    })
    expect(acct.status).toBe(200)
    expect(PaymentAccountView.parse(await acct.json()).sepayConnected).toBe(false)

    const created = await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, postBody)
    expect(created.status).toBe(201)
    const draft = MatchView.parse(await created.json())
    matchId = draft.id
    shareToken = draft.shareToken
    expect(draft.status).toBe('draft')

    const opened = await call('POST', `/v1/clubs/${host.id}/matches/${matchId}/open`, host.admin)
    expect(MatchView.parse(await opened.json()).status).toBe('open')
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches/${matchId}/open`, host.admin),
      409,
      'match_not_draft',
    )
  })

  test('share link preview needs no sign-in; the feed shows it to other clubs', async () => {
    const res = await call('GET', `/v1/match-posts/${shareToken}`)
    expect(res.status).toBe(200)
    const preview = MatchPostPublic.parse(await res.json())
    expect(preview).toMatchObject({
      id: matchId,
      hostClubName: 'host FC',
      // Known before anyone accepts: the guest sees what it will pay.
      feeShares: { host: 350_000, guest: 150_000 },
    })
    expect(JSON.stringify(preview)).not.toContain('0011001234567')
    await problem(await call('GET', `/v1/match-posts/xxxxxxxxxxxxxxxxxxxxxx`), 404, 'not_found')

    const feed = MatchPostList.parse(
      await (await call('GET', `/v1/clubs/${guest.id}/open-matches`, guest.member)).json(),
    )
    expect(feed.items.map((p) => p.id)).toContain(matchId)
  })

  test('accept: own post refused, guest wins, the third club is too late', async () => {
    await problem(
      await call('POST', `/v1/clubs/${host.id}/match-acceptances`, host.admin, { shareToken }),
      409,
      'own_match',
    )
    clock = new Date(T0.getTime() + 1 * H)
    // With a deposit, the guest needs a receiving account first (refunds are paid there).
    await problem(
      await call('POST', `/v1/clubs/${guest.id}/match-acceptances`, guest.admin, { shareToken }),
      409,
      'payment_account_required',
    )
    const acct = await call('PUT', `/v1/clubs/${guest.id}/payment-account`, guest.admin, {
      bankBin: '970416',
      accountNumber: '257678859',
      accountName: 'GUEST ADMIN',
    })
    expect(acct.status).toBe(200)
    const res = await call('POST', `/v1/clubs/${guest.id}/match-acceptances`, guest.admin, {
      shareToken,
    })
    expect(res.status).toBe(200)
    const view = MatchView.parse(await res.json())
    expect(view).toMatchObject({
      status: 'pending_deposit',
      viewerSide: 'guest',
      guestClubName: 'guest FC',
    })
    await problem(
      await call('POST', `/v1/clubs/${outsider.id}/match-acceptances`, outsider.admin, {
        shareToken,
      }),
      404,
      'not_found',
    )
    await problem(
      await call('GET', `/v1/clubs/${outsider.id}/matches/${matchId}`, outsider.admin),
      404,
      'not_found',
    )
  })

  test('deposit: VietQR for the payer, SePay webhook settles it', async () => {
    const deps = DepositList.parse(
      await (
        await call('GET', `/v1/clubs/${guest.id}/matches/${matchId}/deposits`, guest.admin)
      ).json(),
    )
    expect(deps.items).toHaveLength(1)
    const d = deps.items[0]!
    expect(d).toMatchObject({ payerSide: 'guest', amount: 150_000, status: 'pending' })
    expect(d.vietQr).toMatch(/^000201010212/)
    expect(d.vietQr).toContain(d.referenceCode)

    const keyRes = await call('POST', `/v1/clubs/${host.id}/payment-account/sepay-key`, host.admin)
    expect(keyRes.status).toBe(201)
    const key = WebhookKeyIssued.parse(await keyRes.json())
    const hook = (body: unknown, apiKey = key.apiKey) =>
      call('POST', key.webhookPath, undefined, body, { authorization: `Apikey ${apiKey}` })
    const tx = {
      id: 7001,
      gateway: 'Vietcombank',
      transactionDate: '2027-06-01 08:30:00',
      accountNumber: '0011001234567',
      code: null,
      content: `TRANSFER ${d.referenceCode} deposit`,
      transferType: 'in',
      transferAmount: 150_000,
      accumulated: 0,
      subAccount: '',
      referenceCode: 'FT1',
      description: '',
    }
    await problem(await hook(tx, 'wrong'), 401, 'webhook_unauthorized')
    await problem(
      await call('POST', `/v1/webhooks/sepay/${guest.id}`, undefined, tx, {
        authorization: `Apikey ${key.apiKey}`,
      }),
      401,
      'webhook_unauthorized',
    )
    await problem(await hook('{nope'), 400, 'validation_failed')
    await problem(await hook({ ...tx, transferType: 'sideways' }), 400, 'validation_failed')

    for (let i = 0; i < 2; i++) {
      const ok = await hook(tx)
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual({ success: true })
    }
    const view = MatchView.parse(
      await (await call('GET', `/v1/clubs/${host.id}/matches/${matchId}`, host.member)).json(),
    )
    expect(view.status).toBe('confirmed')
    expect(view.deposits[0]).toMatchObject({ status: 'paid', payee: null })

    const txs = await call(
      'GET',
      `/v1/clubs/${host.id}/bank-transactions?status=matched`,
      host.admin,
    )
    expect(((await txs.json()) as { items: unknown[] }).items).toHaveLength(1)
  })

  test('attendance: own answer, captain on behalf, own-side sheet, organiser note', async () => {
    const path = (c: Club, rest: string) => `/v1/clubs/${c.id}/matches/${matchId}/${rest}`
    const mine = await call('PUT', path(guest, 'attendance/me'), guest.member, { state: 'going' })
    expect(mine.status).toBe(200)
    expect(MatchView.parse(await mine.json())).toMatchObject({
      attendance: {
        open: true,
        guest: { going: 1, absent: 0, pending: 1, rosterSize: 2 },
        viewer: { state: 'going', answeredBySelf: true },
      },
      viewerTodo: { needsAttendance: false },
    })

    const byCaptain = await call('PUT', path(host, `attendance/${host.member}`), host.admin, {
      state: 'absent',
    })
    expect(byCaptain.status).toBe(200)
    expect(MatchAttendanceSheet.parse(await byCaptain.json()).counts).toEqual({
      going: 0,
      absent: 1,
      pending: 1,
      rosterSize: 2,
    })
    const sheet = MatchAttendanceSheet.parse(
      await (await call('GET', path(host, 'attendance'), host.member)).json(),
    )
    expect(sheet.members.map((m) => [m.displayName, m.state])).toEqual([
      ['host admin', 'pending'],
      ['host member', 'absent'],
    ])

    const note = await call('PUT', path(host, 'organiser-note'), host.admin, { text: 'White kit' })
    expect(note.status).toBe(200)
    const theirs = MatchView.parse(
      await (await call('GET', `/v1/clubs/${guest.id}/matches/${matchId}`, guest.admin)).json(),
    )
    expect(theirs.organiserNote?.text).toBe('White kit')
    expect(theirs.viewerTodo.needsAttendance).toBe(true)

    // Refusals.
    const going = { state: 'going' }
    await problem(
      await call('PUT', path(host, 'attendance/me'), undefined, going),
      401,
      'unauthenticated',
    )
    await problem(
      await call('PUT', path(host, 'attendance/me'), host.member, { state: 'maybe' }),
      400,
      'validation_failed',
    )
    await problem(
      await call('PUT', path(host, `attendance/${host.admin}`), host.member, going),
      403,
      'forbidden',
    )
    await problem(
      await call('PUT', path(host, `attendance/${guest.member}`), host.admin, going),
      404,
      'not_found',
    )
    await problem(
      await call('PUT', path(guest, 'organiser-note'), guest.admin, { text: 'x' }),
      403,
      'not_host',
    )
    await problem(await call('GET', path(outsider, 'attendance'), outsider.admin), 404, 'not_found')
    await problem(
      await call('PUT', path(outsider, 'attendance/me'), outsider.admin, going),
      404,
      'not_found',
    )
    const saved = clock
    clock = kickoff
    await problem(
      await call('PUT', path(host, 'attendance/me'), host.member, going),
      409,
      'match_already_started',
    )
    clock = saved
  })

  test('check-in, result, rating, reputation', async () => {
    clock = kickoff
    const res = await call(
      'POST',
      `/v1/clubs/${guest.id}/matches/${matchId}/checkins`,
      guest.member,
      {
        ...pitch,
        accuracyM: 8,
      },
    )
    expect(res.status).toBe(201)
    expect(CheckinView.parse(await res.json()).distanceM).toBe(0)
    expect(sink.items).toHaveLength(1)
    await problem(
      await call('POST', `/v1/clubs/${guest.id}/matches/${matchId}/checkins`, guest.member, {
        ...pitch,
        accuracyM: 8,
      }),
      409,
      'already_checked_in',
    )

    clock = new Date(kickoff.getTime() + 2 * H)
    const score = { outcome: 'played', hostScore: 1, guestScore: 2 }
    expect(
      (await call('POST', `/v1/clubs/${host.id}/matches/${matchId}/result`, host.admin, score))
        .status,
    ).toBe(200)
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches/${matchId}/result/confirm`, host.admin),
      403,
      'cannot_confirm_own_result',
    )
    const done = MatchView.parse(
      await (
        await call('POST', `/v1/clubs/${guest.id}/matches/${matchId}/result/confirm`, guest.admin)
      ).json(),
    )
    // The host lost 1-2; the shares are the ones agreed in the post.
    expect(done).toMatchObject({ status: 'played', feeShares: { host: 350_000, guest: 150_000 } })
    expect(done.deposits[0]!.status).toBe('refunded')

    const rated = await call(
      'POST',
      `/v1/clubs/${guest.id}/matches/${matchId}/rating`,
      guest.admin,
      {
        score: 5,
        tags: ['on_time'],
      },
    )
    expect(rated.status).toBe(201)
    await problem(
      await call('POST', `/v1/clubs/${guest.id}/matches/${matchId}/rating`, guest.admin, {
        score: 5,
      }),
      409,
      'already_rated',
    )

    const rep = TeamReputation.parse(
      await (await call('GET', `/v1/teams/${guest.id}/reputation`, outsider.member)).json(),
    )
    expect(rep.reliability.matches).toBe(1)
    expect(rep.level.rating).toBeGreaterThan(1500)
    await problem(
      await call(
        'GET',
        `/v1/teams/00000000-0000-4000-8000-000000000000/reputation`,
        outsider.member,
      ),
      404,
      'not_found',
    )

    const past = MatchList.parse(
      await (await call('GET', `/v1/clubs/${guest.id}/matches?scope=past`, guest.member)).json(),
    )
    expect(past.items.map((m) => m.id)).toContain(matchId)
  })

  test('the verified-phone rule for deposits comes from the config store (ADR 0044)', async () => {
    clock = new Date(T0.getTime() + 2 * H)
    const fourth = await seedClub('fourth')
    const [unverified] = await db
      .insert(schema.users)
      .values({ name: 'fourth captain', email: 'fourth.captain@example.test' })
      .returning({ id: schema.users.id })
    await db
      .insert(schema.clubMembers)
      .values({ clubId: fourth.id, userId: unverified!.id, role: 'admin', status: 'active' })
    await call('PUT', `/v1/clubs/${fourth.id}/payment-account`, fourth.admin, {
      bankBin: '970416',
      accountNumber: '444455556',
      accountName: 'FOURTH ADMIN',
    })
    const later = new Date(kickoff.getTime() + 48 * H)
    const draft = MatchView.parse(
      await (
        await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, {
          ...postBody,
          startsAt: later.toISOString(),
          endsAt: new Date(later.getTime() + 1.5 * H).toISOString(),
        })
      ).json(),
    )
    await call('POST', `/v1/clubs/${host.id}/matches/${draft.id}/open`, host.admin)
    const accept = () =>
      call('POST', `/v1/clubs/${fourth.id}/match-acceptances`, unverified!.id, {
        shareToken: draft.shareToken,
      })
    await problem(await accept(), 403, 'phone_verification_required')
    const admin = { kind: 'cli', name: 'test', role: 'admin' } as const
    const v = await publishConfig(db, admin, 'phone_verification', {
      document: { ...DEFAULT_PHONE_VERIFICATION_CONFIG, requireVerifiedPhoneForDeposits: false },
      baseVersion: 0,
    })
    expect((await accept()).status).toBe(200)
    await publishConfig(db, admin, 'phone_verification', {
      document: DEFAULT_PHONE_VERIFICATION_CONFIG,
      baseVersion: v.version,
    })
  })

  test('cancel after kick-off is refused with a code', async () => {
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches/${matchId}/cancel`, host.admin),
      409,
      'invalid_transition',
    )
  })
})

describe('sports and formats (ADR 0052)', () => {
  test('a volleyball team match posts without a pitch size; unknown sports are refused', async () => {
    clock = T0
    const startsAt = new Date(T0.getTime() + 200 * H)
    const created = await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, {
      venueName: 'Hall 3',
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 2 * H).toISOString(),
      sport: 'volleyball',
      levelMin: 1,
      levelMax: 2,
      genderMix: 'mixed',
      amenities: ['roof'],
      feeSplit: 'split_even',
      pitchFee: 400_000,
      depositAmount: 0,
      visibility: 'public',
    })
    expect(created.status).toBe(201)
    expect(MatchView.parse(await created.json())).toMatchObject({
      sport: 'volleyball',
      format: 'team_match',
      pitchType: null,
      postState: 'open',
      genderMix: 'mixed',
      amenities: ['roof'],
    })
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, {
        ...postBody,
        sport: 'curling',
      }),
      400,
      'sport_not_supported',
    )
    await problem(
      await call('POST', `/v1/clubs/${host.id}/matches`, host.admin, {
        ...postBody,
        format: 'open_session',
      }),
      400,
      'validation_failed',
    )
  })
})

describe('contract', () => {
  test('every match route is in the OpenAPI document with problem responses', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' })
    for (const r of Object.values(matchRoutes)) {
      const op = (doc.paths[r.path] as Record<string, { responses: Record<string, unknown> }>)[
        r.method
      ]
      expect(op, r.operationId).toBeDefined()
      expect(Object.keys(op!.responses).some((s) => Number(s) >= 400)).toBe(true)
    }
  })

  test('without a database, data routes answer problem+json 500', async () => {
    const bare = createApp({ auth })
    const res = await bare.request(`/v1/match-posts/${'x'.repeat(22)}`)
    expect(res.status).toBe(500)
    expect(Problem.parse(await res.json()).code).toBe('internal')
  })
})
