import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { clerkAccount } from '@/components/account/clerk-account'
import { needsProof } from '@/lib/clerk-errors'

// What we ask of Clerk's documented resources, and how their answers are read. Clerk itself is not here.
const done = vi.fn(async () => undefined)
const email = (id: string, address: string, status = 'verified', linked = 0) => ({
  id,
  emailAddress: address,
  verification: { status },
  linkedTo: Array(linked).fill({}),
  prepareVerification: vi.fn(async () => undefined),
  attemptVerification: vi.fn(async () => undefined),
  destroy: vi.fn(async () => undefined),
})
const google = (status: string, error: { code: string } | null = null) => ({
  id: 'ea_1',
  provider: 'google',
  emailAddress: 'g@gmail.com',
  verification: { status, error },
  destroy: vi.fn(async () => undefined),
  reauthorize: vi.fn(),
})
const user = {
  primaryEmailAddressId: 'em_1',
  emailAddresses: [email('em_2', 'b@example.com', 'unverified'), email('em_1', 'a@example.com')],
  externalAccounts: [] as ReturnType<typeof google>[],
  passwordEnabled: true,
  reload: done,
  update: vi.fn(async () => undefined),
  updatePassword: vi.fn(async () => undefined),
  createEmailAddress: vi.fn(async () => ({ id: 'em_3' })),
  createExternalAccount: vi.fn(),
  getSessions: vi.fn(),
}
const session = {
  id: 's_1',
  getToken: vi.fn(async () => 'token'),
  startVerification: vi.fn(),
  prepareFirstFactorVerification: vi.fn(async () => undefined),
  attemptFirstFactorVerification: vi.fn(),
}
let emit: (r: unknown) => void = () => undefined
const clerk = {
  user: user as typeof user | null,
  session,
  signOut: vi.fn(async () => undefined),
  addListener: (l: typeof emit) => {
    emit = l
    return () => undefined
  },
}
vi.mock('@clerk/nextjs', () => ({ useClerk: () => clerk }))
vi.mock('@/app/[locale]/(main)/notifications/push-actions', () => ({ turnPushOff: vi.fn() }))

const open = () => renderHook(() => clerkAccount.useAccount()).result
beforeEach(() => {
  vi.clearAllMocks()
  user.externalAccounts = []
  clerk.user = user
})

test('the primary address is the one Clerk names, not the first in the list', () => {
  const view = open()
  expect(view.current.account).toBeNull()
  act(() => emit({ user }))
  expect(view.current.account).toMatchObject({
    primary: { id: 'em_1', address: 'a@example.com' },
    others: [{ id: 'em_2', verified: false }],
    hasPassword: true,
    google: null,
  })
  act(() => emit({ user: { ...user, externalAccounts: [google('failed', { code: 'x_y' })] } }))
  expect(view.current.account).toMatchObject({ google: null, googleProblem: 'x_y' })
  act(() => emit({ user: { ...user, externalAccounts: [google('verified')] } }))
  expect(view.current.account).toMatchObject({ google: { address: 'g@gmail.com' } })
})

test('email and password: exactly this is asked of Clerk', async () => {
  const { port } = open().current
  expect(await port.addEmail('c@example.com')).toEqual({ error: null, id: 'em_3' })
  expect(user.createEmailAddress).toHaveBeenCalledWith({ email: 'c@example.com' })
  await port.sendEmailCode('em_2')
  expect(user.emailAddresses[0]!.prepareVerification).toHaveBeenCalledWith({
    strategy: 'email_code',
  })
  await port.verifyEmail('em_2', '424242')
  expect(user.emailAddresses[0]!.attemptVerification).toHaveBeenCalledWith({ code: '424242' })
  await port.makePrimary('em_2')
  expect(user.update).toHaveBeenCalledWith({ primaryEmailAddressId: 'em_2' })
  await port.setPassword({ next: 'n' })
  expect(user.updatePassword).toHaveBeenLastCalledWith({
    newPassword: 'n',
    signOutOfOtherSessions: true,
  })
  await port.setPassword({ current: 'c', next: 'n' })
  expect(user.updatePassword).toHaveBeenLastCalledWith({
    currentPassword: 'c',
    newPassword: 'n',
    signOutOfOtherSessions: true,
  })
  expect((await port.sendEmailCode('em_9')).error).toMatchObject({ code: 'resource_not_found' })
})

test('Google: there and back to our own page, and a failed try is taken up again', async () => {
  const assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, origin: 'https://app.example', assign })
  const to = {
    verification: { externalVerificationRedirectURL: new URL('https://accounts.google.com/x') },
  }
  user.createExternalAccount.mockResolvedValue(to)
  const { port } = open().current
  expect(await port.connectGoogle('/vi/profile/account')).toEqual({ error: null })
  const redirectUrl = 'https://app.example/vi/profile/account'
  expect(user.createExternalAccount).toHaveBeenCalledWith({ strategy: 'oauth_google', redirectUrl })
  expect(assign).toHaveBeenCalledWith('https://accounts.google.com/x')
  const failed = google('failed', { code: 'x' })
  failed.reauthorize.mockResolvedValue(to)
  user.externalAccounts = [failed]
  await port.connectGoogle('/vi/profile/account')
  expect(failed.reauthorize).toHaveBeenCalledWith({ redirectUrl })
  vi.unstubAllGlobals()
})

test('devices: only live ones, this one marked, no network address', async () => {
  const revoke = vi.fn(async () => undefined)
  const s = (id: string, status: string) => ({
    id,
    status,
    revoke,
    lastActiveAt: new Date(0),
    latestActivity: {
      browserName: 'Chrome',
      deviceType: 'Android',
      isMobile: true,
      city: 'Hue',
      country: 'VN',
      ipAddress: '203.0.113.9',
    },
  })
  user.getSessions.mockResolvedValue([s('s_1', 'active'), s('s_2', 'active'), s('s_3', 'ended')])
  const { port } = open().current
  const r = await port.devices()
  expect(r.devices?.map((d) => [d.id, d.current])).toEqual([
    ['s_1', true],
    ['s_2', false],
  ])
  expect(JSON.stringify(r)).not.toContain('203.0.113.9')
  await port.endDevice('s_2')
  expect(revoke).toHaveBeenCalledTimes(1)
})

test('the proof: the primary address gets the code, and the token is renewed when it is done', async () => {
  session.startVerification.mockResolvedValue({
    status: 'needs_first_factor',
    supportedFirstFactors: [
      { strategy: 'email_code', emailAddressId: 'em_2' },
      { strategy: 'email_code', emailAddressId: 'em_1' },
      { strategy: 'password' },
      { strategy: 'passkey' },
    ],
    supportedSecondFactors: null,
  })
  session.attemptFirstFactorVerification.mockResolvedValue({ status: 'complete' })
  const { port } = open().current
  expect((await port.proof.start()).proof).toEqual({
    done: false,
    second: false,
    ways: ['password', 'email_code'],
  })
  await port.proof.send('email_code')
  expect(session.prepareFirstFactorVerification).toHaveBeenCalledWith({
    strategy: 'email_code',
    emailAddressId: 'em_1',
  })
  expect(session.getToken).not.toHaveBeenCalled()
  expect((await port.proof.give('email_code', '424242')).proof?.done).toBe(true)
  expect(session.getToken).toHaveBeenCalledWith({ skipCache: true })
})

test("Clerk's demand for a proof is told apart, and a lost session is an answer", async () => {
  const demand = { status: 403, errors: [{ code: 'session_reverification_required' }] }
  user.update.mockRejectedValueOnce(demand)
  const { port } = open().current
  expect(needsProof((await port.makePrimary('em_2')).error)).toBe(true)
  clerk.user = null
  expect((await port.makePrimary('em_2')).error).toMatchObject({ code: 'resource_not_found' })
})
