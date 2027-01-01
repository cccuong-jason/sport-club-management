import { act, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { clerkAccount } from '@/components/account/clerk-account'
import { AvatarMenu } from '@/components/shell/AvatarMenu'

/* Every way out ends push in this browser first, while the server still knows who asks (ADR 0088). */

const order: string[] = []
const clerk = vi.hoisted(() => ({
  user: null,
  signOut: vi.fn(),
  addListener: () => () => undefined,
}))
const push = vi.hoisted(() => ({ turnPushOff: vi.fn() }))
vi.mock('@clerk/nextjs', () => ({ useClerk: () => clerk }))
vi.mock('@/app/[locale]/(main)/notifications/push-actions', () => push)
vi.mock('@/app/[locale]/(main)/settings/actions', () => ({ setClubContextAction: vi.fn() }))

beforeEach(() => {
  order.length = 0
  vi.clearAllMocks()
  clerk.signOut.mockImplementation(async () => void order.push('signed out'))
  push.turnPushOff.mockImplementation(async () => void order.push('server'))
  const subscription = {
    endpoint: 'https://push.example/1',
    unsubscribe: async () => void order.push('browser'),
  }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => subscription },
      }),
    },
  })
})

async function fromTheMenu() {
  const player = { name: 'Ann', email: 'ann@example.com', photoUrl: null }
  render(<AvatarMenu player={player} clubs={[]} activeClubId={null} authMode="clerk" />)
  await userEvent.click(screen.getByRole('button', { name: /Shell.accountMenu/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Shell.signOut' }))
  await vi.waitFor(() => expect(clerk.signOut).toHaveBeenCalledWith({ redirectUrl: '/' }))
}
async function fromTheAccount() {
  const { result } = renderHook(() => clerkAccount.useAccount())
  await act(() => result.current.port.signOut('/vi/forgot-password'))
  expect(clerk.signOut).toHaveBeenCalledWith({ redirectUrl: '/vi/forgot-password' })
}

describe.each([
  ['the menu', fromTheMenu],
  ['the account page', fromTheAccount],
])('from %s', (_, leave) => {
  test('push ends first', async () => {
    await leave()
    expect(order).toEqual(['browser', 'server', 'signed out'])
    expect(push.turnPushOff).toHaveBeenCalledWith('https://push.example/1')
  })

  test('a failure there does not keep anybody in', async () => {
    push.turnPushOff.mockRejectedValue(new Error('offline'))
    await leave()
    expect(order).toEqual(['browser', 'signed out'])
  })
})
