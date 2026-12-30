import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { ForgotPassword } from '@/components/account/ForgotPassword'
import {
  clerkRefusal,
  FAKE_CODE,
  FAKE_OLD_CODE,
  FakeSignIn,
} from '@/components/account/fake/fake-sign-in'
import type { SignInHooks } from '@/components/account/ports'
import { CODE_LIFE_MS, codeWay, readAsked, stepAfter, tidyCode } from '@/lib/reset-steps'

// Clerk is a fake here: these tests hold our steps and words, not Clerk's answers.
const R = 'Account.reset'
const assign = vi.fn()

function hooksOf(signIn: FakeSignIn, signedIn = false): SignInHooks {
  return {
    useSignIn: () => {
      useSyncExternalStore(signIn.subscribe, signIn.snapshot)
      return { signIn }
    },
    useAuth: () => ({ isLoaded: true, isSignedIn: signedIn }),
  }
}
function open(signIn = new FakeSignIn(async () => undefined), signedIn = false) {
  const view = render(
    <ForgotPassword
      hooks={hooksOf(signIn, signedIn)}
      target="/vi/games/mine"
      signInHref="/vi/sign-in?redirect_url=%2Fvi%2Fgames%2Fmine"
    />,
  )
  return { signIn, ...view }
}
const title = (key: string) => screen.findByRole('heading', { level: 1, name: `${R}.${key}` })
/** In one event, not one for every letter: these tests fill many fields. */
async function fill(label: string, value: string) {
  const field = screen.getByLabelText(`Account.fields.${label}`)
  await userEvent.clear(field)
  await userEvent.click(field)
  if (value) await userEvent.paste(value)
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
async function ask(email: string) {
  await fill('email', email)
  await press(`${R}.email.send`)
}
async function enter(code: string) {
  await fill('code', code)
  await press(`${R}.code.check`)
}
async function save(password: string) {
  await fill('newPassword', password)
  await press(`${R}.password.save`)
}
const problem = async (key: string) =>
  expect(await screen.findByRole('alert')).toHaveTextContent(`Account.errors.${key}`)

beforeEach(() => {
  sessionStorage.clear()
  assign.mockReset()
  vi.stubGlobal('location', { ...window.location, assign })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** All the words of the step for the code. They name the address typed, never what is known of it. */
const CODE_SCREEN = [
  'reset.code.title',
  'reset.code.body',
  'fields.code',
  'reset.code.check',
  'reset.code.missing',
  'reset.code.missingBody',
  'reset.google',
  'fields.resendIn',
  'reset.code.another',
  'reset.toSignIn',
]
  .map((key) => `Account.${key}`)
  .join('')

describe('a forgotten password', () => {
  test('email, code, new password, signed in and on to the page they came for', async () => {
    const { signIn } = open()
    await title('email.title')
    await ask('player@e2e.test')
    expect(await title('code.title')).toHaveFocus()
    await userEvent.type(screen.getByLabelText('Account.fields.code'), FAKE_CODE)
    await press(`${R}.code.check`)
    expect(await title('password.title')).toHaveFocus()
    expect(screen.getByLabelText('Account.fields.newPassword')).toHaveAttribute(
      'autocomplete',
      'new-password',
    )
    await save('a calm long password')
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/vi/games/mine'))
    expect(assign).toHaveBeenCalledTimes(1)
    expect(signIn.lastSignOutOthers).toBe(true)
    expect(readAsked()).toBeNull()
  })

  // Three tests, each held to the same words: with an account, without a password, without an account.
  test.each(['player@e2e.test', 'google-only@e2e.test', 'nobody@e2e.test'])(
    'the same screens and words for every address: %s',
    async (email) => {
      const { container } = open()
      await title('email.title')
      await ask(email)
      await title('code.title')
      expect(container.textContent).toBe(CODE_SCREEN)
      const said = []
      for (const _ of [1, 2, 3, 4]) {
        await enter('000000')
        said.push((await screen.findByRole('alert')).textContent!)
      }
      expect(said).toEqual([
        'Account.errors.codeWrong',
        'Account.errors.codeWrong',
        'Account.errors.codeSpent',
        'Account.errors.codeSpent',
      ])
    },
  )

  test('an account made with Google is signed in by the code, where Clerk sends one', async () => {
    const { signIn } = open()
    await title('email.title')
    await ask('google-code@e2e.test')
    await title('code.title')
    await enter(FAKE_CODE)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/vi/games/mine'))
    expect(signIn.calls).toContain('send email_code')
  })

  test('refused emails, codes and passwords say why, and the field has the focus', async () => {
    open()
    await title('email.title')
    await ask('not-an-email')
    await problem('emailInvalid')
    expect(screen.getByLabelText('Account.fields.email')).toHaveFocus()
    expect(screen.getByLabelText('Account.fields.email')).toHaveAttribute('aria-invalid', 'true')
    await ask('busy@e2e.test')
    await problem('tooMany')
    await ask('player@e2e.test')
    await title('code.title')
    await enter('12')
    await problem('codeShort')
    await enter(FAKE_OLD_CODE)
    await problem('codeExpired')
    await enter(FAKE_CODE)
    await title('password.title')
    await save('short')
    await problem('passwordShort')
    await save('password1')
    await problem('passwordLeaked')
    await save('aaaaaaaa')
    await problem('passwordWeak')
    expect(screen.getByLabelText('Account.fields.newPassword')).toHaveFocus()
  })

  test('a code is out of date after its ten minutes, account or not', async () => {
    open()
    await title('email.title')
    await ask('nobody@e2e.test')
    await title('code.title')
    const late = Date.now() + CODE_LIFE_MS + 1000
    vi.spyOn(Date, 'now').mockReturnValue(late)
    await enter('000000')
    await problem('codeExpired')
    vi.mocked(Date.now).mockRestore()
  })

  test('a new code waits half a minute, and gives new tries', async () => {
    const { signIn } = open()
    await title('email.title')
    await ask('player@e2e.test')
    await title('code.title')
    const again = screen.getByRole('button', { name: 'Account.fields.resendIn' })
    expect(again).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(again)
    expect(signIn.calls.filter((c) => c.startsWith('send'))).toHaveLength(1)
    for (const _ of [1, 2, 3]) await enter('000000')
    await problem('codeSpent')
    const later = Date.now() + 31_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    await waitFor(() => screen.getByRole('button', { name: 'Account.fields.resend' }), {
      timeout: 2500,
    })
    await press('Account.fields.resend')
    clock.mockRestore()
    await waitFor(() => expect(readAsked(later)?.tries).toBe(0))
    await enter(FAKE_CODE)
    await title('password.title')
  })

  test('a reload stays at the code, and at the new password', async () => {
    const first = open()
    await title('email.title')
    await ask('player@e2e.test')
    await title('code.title')
    first.unmount()
    const second = open()
    await title('code.title')
    await enter(FAKE_CODE)
    await title('password.title')
    second.unmount()
    open()
    await title('password.title')
  })

  test('another email starts again; a code for the old one is worth nothing', async () => {
    open()
    await title('email.title')
    await ask('player@e2e.test')
    await title('code.title')
    await press(`${R}.code.another`)
    await title('email.title')
    await ask('nobody@e2e.test')
    await title('code.title')
    await enter(FAKE_CODE)
    await problem('codeWrong')
  })

  test('a second factor and a new device are asked for here', async () => {
    const { unmount } = open()
    await title('email.title')
    await ask('two-steps@e2e.test')
    await title('code.title')
    await enter(FAKE_CODE)
    await title('password.title')
    await save('a calm long password')
    await title('second.title')
    await press(`${R}.second.use.backup_code`)
    await enter(FAKE_CODE)
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1))
    unmount()
    sessionStorage.clear()
    const { signIn } = open()
    await title('email.title')
    await ask('new-device@e2e.test')
    await title('code.title')
    await enter(FAKE_CODE)
    await title('password.title')
    await save('a calm long password')
    await title('second.title')
    expect(signIn.calls).toContain('send second')
    await enter('000000')
    await problem('codeWrong')
    await enter(FAKE_CODE)
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(2))
  })

  test('a status this page does not know leads to the sign-in page, with the way back', async () => {
    open()
    await title('email.title')
    await ask('odd@e2e.test')
    await title('code.title')
    await enter(FAKE_CODE)
    await title('password.title')
    await save('a calm long password')
    await title('elsewhere.title')
    expect(screen.getByRole('link', { name: `${R}.toSignIn` })).toHaveAttribute(
      'href',
      '/vi/sign-in?redirect_url=%2Fvi%2Fgames%2Fmine',
    )
  })

  test('an attempt that ended at Clerk goes back to the email', async () => {
    const { signIn } = open()
    await title('email.title')
    await ask('player@e2e.test')
    await title('code.title')
    signIn.resetPasswordEmailCode.verifyCode = async () => ({
      error: clerkRefusal('resource_not_found', 404),
    })
    await enter(FAKE_CODE)
    await title('email.title')
    await problem('startAgain')
  })

  test('somebody signed in has nothing to do here', async () => {
    await act(async () => {
      open(undefined, true)
    })
    expect(globalThis.__TEST_ROUTER__.replace).toHaveBeenCalledWith('/home')
  })
})

test('the steps without a screen', () => {
  expect(tidyCode(' 424-242 9')).toBe('424242')
  expect(codeWay([{ strategy: 'oauth_google' }])).toBeNull()
  const at = (status: string | null) => ({
    status,
    identifier: null,
    supportedSecondFactors: [{ strategy: 'passkey' }],
    firstFactorVerification: { strategy: null, status: null },
  })
  // A second check only by passkey: this page cannot do it.
  expect(stepAfter(at('needs_second_factor'))).toBe('elsewhere')
  expect(stepAfter(at('needs_identifier'))).toBe('elsewhere')
  expect(stepAfter(at('complete'))).toBeNull()
})
