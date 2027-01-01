import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AccountPanel } from '@/components/account/AccountPanel'
import { DeleteAccount, ProblemActions } from '@/components/account/DeleteAccount'
import {
  FAKE_PASSWORD,
  FakeAccount,
  fakeState,
  type FakeState,
} from '@/components/account/fake/fake-account'
import { FAKE_CODE } from '@/components/account/fake/fake-sign-in'
import type { AccountHooks } from '@/components/account/ports'

// Clerk and the server actions are fakes here: these tests hold our steps, order and words.
const actions = vi.hoisted(() => ({
  checkNewEmailAction: vi.fn(),
  syncEmailAction: vi.fn(),
  deleteAccountAction: vi.fn(),
  finishDeletionAction: vi.fn(),
}))
vi.mock('@/app/[locale]/(main)/profile/account/actions', () => actions)
vi.mock('@/app/[locale]/(main)/notifications/push-actions', () => ({ turnPushOff: vi.fn() }))

const go = vi.fn()
const P = 'Account.page'
const okay = (code: string) => ({ success: true, code })
const refused = (code: string) => ({ success: false, code })

function fake(patch: Partial<FakeState> = {}) {
  const port = new FakeAccount({ ...fakeState('me@example.com'), ...patch }, async () => {}, go)
  const hooks: AccountHooks = {
    useAccount: () => ({ account: useSyncExternalStore(port.subscribe, port.snapshot), port }),
  }
  return { port, hooks }
}
function open(patch: Partial<FakeState> = {}) {
  const { port, hooks } = fake({ fresh: true, ...patch })
  render(
    <AccountPanel
      hooks={hooks}
      path="/vi/profile/account"
      signInHref="/vi/sign-in?redirect_url=x"
      forgotHref="/vi/forgot-password?redirect_url=x"
    />,
  )
  return port
}
const part = (name: string) => within(screen.getByRole('region', { name: `${P}.${name}.title` }))
const press = async (scope: Pick<typeof screen, 'findByRole'>, name: string | RegExp) =>
  userEvent.click(await scope.findByRole('button', { name }))
async function fill(label: string, value: string) {
  const field = await screen.findByLabelText(`Account.fields.${label}`)
  await userEvent.clear(field)
  await userEvent.click(field)
  await userEvent.paste(value)
}

beforeEach(() => {
  sessionStorage.clear()
  vi.resetAllMocks()
  actions.checkNewEmailAction.mockResolvedValue(okay('accountEmailFree'))
  actions.syncEmailAction.mockResolvedValue(okay('accountEmailSaved'))
  vi.stubGlobal('location', { ...window.location, assign: go })
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})
afterEach(() => vi.unstubAllGlobals())

describe('email', () => {
  const toCode = async (email = 'new@example.com') => {
    await press(part('email'), `${P}.email.change`)
    await fill('newEmail', email)
    await press(part('email'), `${P}.email.send`)
  }

  test('a new one: code, free here, primary, saved here, and the old one goes', async () => {
    const port = open()
    await toCode()
    const code = await screen.findByLabelText('Account.fields.code')
    expect(code).toHaveFocus()
    expect(code).toHaveAttribute('autocomplete', 'one-time-code')
    await fill('code', FAKE_CODE)
    await press(part('email'), `${P}.email.confirm`)
    expect(await screen.findByText(`${P}.email.changed`)).toHaveAttribute('role', 'status')
    expect(port.calls).toEqual([
      'add email',
      'send em_2',
      'verify em_2',
      'primary em_2',
      'remove em_1',
    ])
    expect(actions.checkNewEmailAction).toHaveBeenCalledWith('em_2')
    expect(actions.syncEmailAction).toHaveBeenCalledTimes(1)
    expect(port.snapshot()).toMatchObject({ primary: { address: 'new@example.com' }, others: [] })
  })

  test('one that another account here has never becomes the primary one', async () => {
    actions.checkNewEmailAction.mockResolvedValue(refused('accountEmailTaken'))
    const port = open()
    await toCode()
    await fill('code', FAKE_CODE)
    await press(part('email'), `${P}.email.confirm`)
    expect(await part('email').findByRole('alert')).toHaveTextContent('Account.errors.emailTaken')
    expect(port.snapshot()).toMatchObject({ primary: { id: 'em_1' }, others: [] })
    expect(actions.syncEmailAction).not.toHaveBeenCalled()
  })

  test('refusals stand under the field, and the field has the focus', async () => {
    open()
    await toCode('nonsense')
    const alert = () => part('email').findByRole('alert')
    expect(await alert()).toHaveTextContent('Account.errors.emailInvalid')
    expect(screen.getByLabelText('Account.fields.newEmail')).toHaveFocus()
    await fill('newEmail', 'ME@example.com')
    await press(part('email'), `${P}.email.send`)
    expect(await alert()).toHaveTextContent('Account.errors.emailOwn')
    await fill('newEmail', 'new@example.com')
    await press(part('email'), `${P}.email.send`)
    await fill('code', '000000')
    await press(part('email'), `${P}.email.confirm`)
    expect(await alert()).toHaveTextContent('Account.errors.codeWrong')
    expect(actions.checkNewEmailAction).not.toHaveBeenCalled()
  })

  test('one from Google stays, and that is said', async () => {
    const primary = { id: 'em_1', address: 'g@gmail.com', verified: true, fromGoogle: true }
    const port = open({ primary })
    await toCode()
    await fill('code', FAKE_CODE)
    await press(part('email'), `${P}.email.confirm`)
    expect(await screen.findByText(`${P}.email.changedKept`)).toBeInTheDocument()
    expect(port.snapshot().others).toEqual([primary])
  })

  test('after a reload in the middle: go on with it, or drop it', async () => {
    const others = [{ id: 'em_9', address: 'new@example.com', verified: false, fromGoogle: false }]
    const port = open({ others })
    await press(part('email'), `${P}.email.continue`)
    expect(await screen.findByLabelText('Account.fields.code')).toBeInTheDocument()
    await press(part('email'), `${P}.email.cancel`)
    await press(part('email'), `${P}.email.remove`)
    await waitFor(() => expect(port.snapshot().others).toEqual([]))
  })
})

describe('the fresh proof', () => {
  test('asked for once, then the change goes on; a wrong password can be entered again', async () => {
    const port = open({ fresh: false })
    await press(part('google'), `${P}.google.connect`)
    const dialog = within(await screen.findByRole('dialog', { name: 'Account.proof.title' }))
    const field = await dialog.findByLabelText('Account.fields.currentPassword')
    expect(field).toHaveFocus()
    expect(field).toHaveAttribute('autocomplete', 'current-password')
    await fill('currentPassword', 'wrong')
    await press(dialog, 'Account.proof.go')
    expect(await dialog.findByRole('alert')).toHaveTextContent('Account.errors.passwordWrong')
    await fill('currentPassword', FAKE_PASSWORD)
    await press(dialog, 'Account.proof.go')
    await waitFor(() => expect(go).toHaveBeenCalledWith('/vi/profile/account'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(port.calls.filter((c) => c === 'connect')).toHaveLength(2)
  })

  test('by a code instead; closed, nothing happens and nothing is called an error', async () => {
    const port = open({ fresh: false })
    await press(part('google'), `${P}.google.connect`)
    let dialog = within(await screen.findByRole('dialog'))
    await press(dialog, 'Account.proof.cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(port.snapshot().google).toBeNull()
    await press(part('google'), `${P}.google.connect`)
    dialog = within(await screen.findByRole('dialog'))
    await press(dialog, 'Account.proof.use.email_code')
    await fill('code', FAKE_CODE)
    await press(dialog, 'Account.proof.go')
    await waitFor(() => expect(port.snapshot().google).not.toBeNull())
  })

  test('nothing to prove it with: sign in again', async () => {
    const port = open({ fresh: false, ways: [] })
    await press(part('google'), `${P}.google.connect`)
    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('Account.proof.none')).toBeInTheDocument()
    await press(dialog, 'Account.proof.signInAgain')
    expect(port.calls).toContain('sign out')
    await waitFor(() => expect(go).toHaveBeenCalledWith('/vi/sign-in?redirect_url=x'))
  })
})

test('no network when the proof is asked for: that is said, not "sign in again"', async () => {
  const port = open({ fresh: false })
  port.proof.start = async () => ({ error: new TypeError('Failed to fetch') }) as never
  await press(part('google'), `${P}.google.connect`)
  const dialog = within(await screen.findByRole('dialog'))
  expect(await dialog.findByRole('alert')).toHaveTextContent('Account.errors.offline')
  expect(dialog.queryByRole('button', { name: 'Account.proof.signInAgain' })).toBeNull()
})

describe('password and Google', () => {
  test('a change needs the current one, and signs the other devices out', async () => {
    const port = open()
    await press(part('password'), `${P}.password.change`)
    expect(screen.getByLabelText('Account.fields.currentPassword')).toHaveFocus()
    await fill('currentPassword', 'wrong')
    await fill('newPassword', 'a new password')
    await press(part('password'), `${P}.password.save`)
    expect(await part('password').findByRole('alert')).toHaveTextContent('errors.passwordWrong')
    expect(screen.getByLabelText('Account.fields.currentPassword')).toHaveFocus()
    await fill('currentPassword', FAKE_PASSWORD)
    await fill('newPassword', 'password1')
    await press(part('password'), `${P}.password.save`)
    expect(await part('password').findByRole('alert')).toHaveTextContent('errors.passwordLeaked')
    await fill('newPassword', 'a new password')
    await press(part('password'), `${P}.password.save`)
    expect(await screen.findByText(`${P}.password.changed`)).toBeInTheDocument()
    expect(port.snapshot().devices.map((d) => d.current)).toEqual([true])
  })

  test('made with Google: it cannot be disconnected before there is a password', async () => {
    const port = open({ hasPassword: false, google: { id: 'ea_1', address: 'g@gmail.com' } })
    expect(part('google').queryByRole('button')).toBeNull()
    expect(part('google').getByText(`${P}.google.only`)).toBeInTheDocument()
    await press(part('password'), `${P}.password.add`)
    expect(screen.queryByLabelText('Account.fields.currentPassword')).toBeNull()
    await fill('newPassword', 'a new password')
    await press(part('password'), `${P}.password.save`)
    await press(part('google'), `${P}.google.disconnect`)
    expect(await screen.findByText(`${P}.google.gone`)).toBeInTheDocument()
    expect(port.snapshot()).toMatchObject({ google: null, hasPassword: true })
  })

  test('what went wrong at Google is said on the way back', async () => {
    open({ googleProblem: 'external_account_exists' })
    expect(await part('google').findByRole('alert')).toHaveTextContent('errors.googleTaken')
  })
})

test('the code has a box for each digit over one real field, and its own title', async () => {
  open()
  const title = () => part('email').getByRole('heading', { level: 2 })
  expect(title()).toHaveTextContent(`${P}.email.title`)
  await press(part('email'), `${P}.email.change`)
  await fill('newEmail', 'new@example.com')
  await press(part('email'), `${P}.email.send`)
  await fill('code', '12 34')
  const code = screen.getByLabelText('Account.fields.code')
  expect(code).toHaveValue('1234')
  expect(title()).toHaveTextContent(`${P}.email.codeTitle`)
  const boxes = [...code.parentElement!.querySelectorAll('span')]
  expect(boxes.map((b) => b.textContent)).toEqual(['1', '2', '3', '4', '', ''])
  expect(boxes.findIndex((b) => b.dataset.next)).toBe(4)
  expect(boxes.every((b) => b.getAttribute('aria-hidden') === 'true')).toBe(true)
  await press(part('email'), `${P}.email.cancel`)
  expect(title()).toHaveTextContent(`${P}.email.title`)
})

test('one form at a time: opening the password closes the email', async () => {
  open()
  await press(part('email'), `${P}.email.change`)
  expect(screen.getByLabelText('Account.fields.newEmail')).toBeInTheDocument()
  await press(part('password'), `${P}.password.change`)
  expect(screen.queryByLabelText('Account.fields.newEmail')).toBeNull()
  expect(document.querySelectorAll('.btn-primary')).toHaveLength(1)
})

test('devices: this one is marked and has no button; one, then all others', async () => {
  const port = open()
  const list = part('devices')
  const here = within(await screen.findByRole('region', { name: `${P}.devices.this` }))
  expect(here.getByText(/Chrome/)).toBeInTheDocument()
  expect(here.queryByRole('button')).toBeNull()
  expect(list.getAllByRole('listitem')).toHaveLength(2)
  expect(list.queryByText(/Chrome/)).toBeNull()
  await userEvent.click(within(list.getAllByRole('listitem')[0]!).getByRole('button'))
  expect(await screen.findByText(`${P}.devices.ended`)).toBeInTheDocument()
  expect(list.getAllByRole('listitem')).toHaveLength(1)
  expect(port.calls).toEqual(['end s_2'])
})

describe('deleting the account', () => {
  const show = (patch: Partial<FakeState> = {}) => {
    const { port, hooks } = fake(patch)
    render(<DeleteAccount hooks={hooks} signInHref="/vi/sign-in" />)
    return port
  }
  const confirm = async () => {
    await userEvent.click(screen.getByRole('checkbox'))
    await press(screen, 'Account.delete.go')
  }

  test('not without the tick; then a fresh proof; then out', async () => {
    actions.deleteAccountAction
      .mockResolvedValueOnce(refused('accountVerifyAgain'))
      .mockResolvedValueOnce(okay('accountDeleted'))
    const port = show()
    await press(screen, 'Account.delete.go')
    expect(await screen.findByRole('alert')).toHaveTextContent('Account.delete.sureFirst')
    expect(actions.deleteAccountAction).not.toHaveBeenCalled()
    await confirm()
    await fill('currentPassword', FAKE_PASSWORD)
    await press(screen, 'Account.proof.go')
    await waitFor(() => expect(port.calls).toContain('sign out'))
    expect(actions.deleteAccountAction).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(go).toHaveBeenLastCalledWith(expect.stringMatching(/^\/(vi|en)$/)))
  })

  test('not before the provider has loaded: it could not ask who this is', async () => {
    const { port } = fake()
    render(
      <DeleteAccount
        hooks={{ useAccount: () => ({ account: null, port }) }}
        signInHref="/vi/sign-in"
      />,
    )
    expect(screen.getByRole('button', { name: 'Account.delete.go' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await confirm()
    expect(actions.deleteAccountAction).not.toHaveBeenCalled()
  })

  test('the proof is closed: nothing is deleted', async () => {
    actions.deleteAccountAction.mockResolvedValue(refused('accountVerifyAgain'))
    show()
    await confirm()
    await press(screen, 'Account.proof.cancel')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Account.delete.go' })).toBeInTheDocument(),
    )
    expect(actions.deleteAccountAction).toHaveBeenCalledTimes(1)
    expect(go).not.toHaveBeenCalled()
  })

  test('half done leads to the page that finishes it; no answer is said', async () => {
    actions.deleteAccountAction.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    show()
    await confirm()
    expect(await screen.findByRole('alert')).toHaveTextContent('Account.delete.noAnswer')
    actions.deleteAccountAction.mockResolvedValue(refused('accountDeletionUnfinished'))
    await press(screen, 'Account.delete.go')
    await waitFor(() => expect(go).toHaveBeenCalledWith(expect.stringMatching(/account-problem$/)))
  })

  test('that page tries again, and says when it fails again', async () => {
    actions.finishDeletionAction
      .mockResolvedValueOnce(refused('accountDeletionUnfinished'))
      .mockResolvedValueOnce(okay('accountDeleted'))
    const { port, hooks } = fake()
    render(<ProblemActions hooks={hooks} retry signInHref="/vi/sign-in" />)
    await press(screen, 'Account.problem.finish')
    expect(await screen.findByRole('alert')).toHaveTextContent('accountDeletionUnfinished')
    await press(screen, 'Account.problem.finish')
    await waitFor(() => expect(port.calls).toContain('sign out'))
  })
})
