import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { schema, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { clerkAuthenticator, clerkTokenVerifier, parseAuthorizedParties } from '../src/auth'

/*
 * Session tokens through Clerk's own verification (ADR 0072): really signed, with keys made here. Only the
 * request for the instance's public keys is answered by the test.
 */

const WEB = 'https://web.example'
const OTHER = 'https://other.example'
const SUB = 'user_native'
const secretKey = 'not-a-real-secret'
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
const ours = pair()
const theirs = pair()

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)

function token(
  claims: Record<string, unknown> = {},
  opts: { key?: KeyObject; kid?: string; header?: Record<string, unknown> } = {},
) {
  // The category Clerk puts on session tokens.
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: opts.kid ?? 'ours',
    cat: 'cl_B7d4PD111AAA',
    ...opts.header,
  }
  const t = now()
  const payload = {
    iss: 'https://clerk.example',
    sub: SUB,
    sid: 'sess_1',
    iat: t,
    nbf: t - 10,
    exp: t + 60,
    ...claims,
  }
  const text = `${b64(header)}.${b64(payload)}`
  const signature = createSign('RSA-SHA256')
    .update(text)
    .sign(opts.key ?? ours.privateKey)
  return `${text}.${signature.toString('base64url')}`
}

let db: Database
let app: ReturnType<typeof createApp>

beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: string | URL) => {
    if (!String(url).endsWith('/jwks')) throw new Error(`unexpected request: ${String(url)}`)
    const jwk = {
      ...ours.publicKey.export({ format: 'jwk' }),
      kid: 'ours',
      alg: 'RS256',
      use: 'sig',
    }
    return Response.json({ keys: [jwk] })
  })
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  await db
    .insert(schema.users)
    .values({ name: 'Native', email: 'native@example.test', clerkId: SUB })
  app = createApp({
    db,
    auth: clerkAuthenticator(db, { secretKey, authorizedParties: [WEB], signUp: false }),
  })
}, 120_000)

afterAll(() => {
  vi.unstubAllGlobals()
})

const me = (headers: Record<string, string>) => app.request('/v1/me', { headers })
const asBearer = async (t: string) => (await me({ authorization: `Bearer ${t}` })).status

test('why: with a list, Clerk itself refuses a token without azp', async () => {
  const { verifyToken } = await import('@clerk/backend')
  await expect(verifyToken(token(), { secretKey, authorizedParties: [WEB] })).rejects.toMatchObject(
    { reason: 'token-invalid-authorized-parties' },
  )
  await expect(verifyToken(token(), { secretKey })).resolves.toMatchObject({ sub: SUB })
})

describe('a bearer token, with a list of origins', () => {
  test('without azp (the native app) and with a listed azp it is accepted', async () => {
    expect(await asBearer(token())).toBe(200)
    expect(await asBearer(token({ azp: WEB }))).toBe(200)
  })

  test.each([
    ['another origin', OTHER],
    ['a listed origin with a slash', `${WEB}/`],
    ['empty', ''],
    ['null', null],
    ['a list with the origin in it', [WEB]],
    ['an object', { origin: WEB }],
    ['a number', 0],
    ['false', false],
  ])('azp is %s: refused', async (_name, azp) => {
    expect(await asBearer(token({ azp }))).toBe(401)
  })

  test.each([
    ['expired', () => token({ exp: now() - 60 })],
    ['without an expiry', () => token({ exp: undefined })],
    ['not valid yet', () => token({ nbf: now() + 60 })],
    ['without a subject', () => token({ sub: undefined })],
    ['signed with another key', () => token({}, { key: theirs.privateKey })],
    [
      'signed with a key we do not know',
      () => token({}, { key: theirs.privateKey, kid: 'theirs' }),
    ],
    ['without a signature', () => token({}, { header: { alg: 'none' } }).replace(/[^.]+$/, '')],
    [
      'with azp cut out after signing',
      () => {
        const [head, , sig] = token({ azp: OTHER }).split('.')
        return `${head}.${token().split('.')[1]}.${sig}`
      },
    ],
    [
      'of another kind (machine to machine)',
      () => token({}, { header: { cat: 'cl_B7d4PD333AAA' } }),
    ],
  ])('%s: refused, with and without azp', async (_name, make) => {
    expect(await asBearer(make())).toBe(401)
  })

  test('an expired or forged token does not pass because its azp is listed', async () => {
    expect(await asBearer(token({ azp: WEB, exp: now() - 60 }))).toBe(401)
    expect(await asBearer(token({ azp: WEB }, { key: theirs.privateKey }))).toBe(401)
  })
})

describe('what a browser sends by itself gains nothing', () => {
  test('a valid token in a cookie is not a session here', async () => {
    for (const t of [token(), token({ azp: WEB })])
      expect((await me({ cookie: `__session=${t}; __client_uat=1` })).status).toBe(401)
  })

  test('no CORS: a page of any origin may neither send the header nor read the answer', async () => {
    for (const origin of [WEB, OTHER]) {
      const asked = await app.request('/v1/me', {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization',
        },
      })
      const read = await me({ origin, authorization: `Bearer ${token()}` })
      for (const res of [asked, read])
        expect([...res.headers.keys()].filter((h) => h.startsWith('access-control-'))).toEqual([])
    }
  })
})

test('without a list no origin is checked, as before', async () => {
  for (const authorizedParties of [undefined, []]) {
    const verify = clerkTokenVerifier({ secretKey, authorizedParties })
    expect(await verify(token({ azp: OTHER }))).toBe(SUB)
    expect(await verify(token())).toBe(SUB)
  }
})

test('the list from the environment', () => {
  expect(parseAuthorizedParties(undefined)).toEqual([])
  expect(parseAuthorizedParties(' , ')).toEqual([])
  expect(parseAuthorizedParties(`${WEB}, ${OTHER} ,`)).toEqual([WEB, OTHER])
})
