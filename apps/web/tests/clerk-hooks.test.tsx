import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { clerkSignIn } from '@/components/account/clerk-hooks'

// What we ask of Clerk's documented resources, and how their refusals come back. Clerk itself is not here.
const signIn = {
  status: 'needs_first_factor',
  identifier: 'player@example.com',
  createdSessionId: 'sess_1',
  supportedFirstFactors: [
    { strategy: 'password' },
    { strategy: 'reset_password_email_code', emailAddressId: 'idn_1' },
  ],
  supportedSecondFactors: [{ strategy: 'phone_code', phoneNumberId: 'idn_2' }],
  firstFactorVerification: { strategy: null, status: null },
  create: vi.fn(async () => undefined),
  prepareFirstFactor: vi.fn(async () => undefined),
  attemptFirstFactor: vi.fn(async () => undefined),
  resetPassword: vi.fn(async () => undefined),
  prepareSecondFactor: vi.fn(async () => undefined),
  attemptSecondFactor: vi.fn(async () => undefined),
}
let emit: (r: unknown) => void = () => undefined
const clerk = {
  client: { signIn } as { signIn: typeof signIn } | undefined,
  setActive: vi.fn(async () => undefined),
  addListener: (l: typeof emit) => {
    emit = l
    return () => undefined
  },
}
vi.mock('@clerk/nextjs', () => ({ useClerk: () => clerk }))

const attempt = () => renderHook(() => clerkSignIn.useSignIn()).result.current.signIn

beforeEach(() => {
  vi.clearAllMocks()
  clerk.client = { signIn }
})

test('a reset asks Clerk for exactly this', async () => {
  const a = attempt()
  await a.create({ identifier: 'player@example.com' })
  expect(signIn.create).toHaveBeenCalledWith({ identifier: 'player@example.com' })
  expect(await a.resetPasswordEmailCode.sendCode()).toEqual({ error: null })
  expect(signIn.prepareFirstFactor).toHaveBeenCalledWith({
    strategy: 'reset_password_email_code',
    emailAddressId: 'idn_1',
  })
  await a.resetPasswordEmailCode.verifyCode({ code: '424242' })
  expect(signIn.attemptFirstFactor).toHaveBeenCalledWith({
    strategy: 'reset_password_email_code',
    code: '424242',
  })
  await a.resetPasswordEmailCode.submitPassword({ password: 'x', signOutOfOtherSessions: true })
  expect(signIn.resetPassword).toHaveBeenCalledWith({ password: 'x', signOutOfOtherSessions: true })
  await a.mfa.sendPhoneCode()
  expect(signIn.prepareSecondFactor).toHaveBeenCalledWith({
    strategy: 'phone_code',
    phoneNumberId: 'idn_2',
  })
  const navigate = vi.fn()
  await a.finalize({ navigate })
  expect(clerk.setActive).toHaveBeenCalledWith({ session: 'sess_1', navigate })
})

test('the attempt that ends is read from the answer: the client has dropped it by then', async () => {
  const a = attempt()
  signIn.resetPassword.mockImplementationOnce(async () => {
    clerk.client = { signIn: { ...signIn, status: null, createdSessionId: null } as never }
    return { ...signIn, status: 'complete', createdSessionId: 'sess_2' } as never
  })
  await a.resetPasswordEmailCode.submitPassword({ password: 'x', signOutOfOtherSessions: true })
  expect(a.status).toBe('complete')
  const navigate = vi.fn()
  await a.finalize({ navigate })
  expect(clerk.setActive).toHaveBeenCalledWith({ session: 'sess_2', navigate })
})

test('refusals are answers, also without the factor or without Clerk', async () => {
  const refusal = { status: 422, errors: [{ code: 'form_code_incorrect' }] }
  signIn.attemptFirstFactor.mockRejectedValueOnce(refusal)
  const a = attempt()
  expect(await a.resetPasswordEmailCode.verifyCode({ code: '1' })).toEqual({ error: refusal })
  expect(await a.emailCode.sendCode()).toMatchObject({ error: { code: 'factor_not_found' } })
  clerk.client = undefined
  expect(a.status).toBeNull()
  expect(await a.create({ identifier: 'x' })).toMatchObject({ error: { code: 'network_error' } })
})

test('loaded once Clerk has its client', () => {
  const { result } = renderHook(() => clerkSignIn.useAuth())
  expect(result.current.isLoaded).toBe(false)
  act(() => emit({ client: {}, session: null }))
  expect(result.current).toEqual({ isLoaded: true, isSignedIn: false })
  act(() => emit({ client: {}, session: { status: 'active' } }))
  expect(result.current.isSignedIn).toBe(true)
})
