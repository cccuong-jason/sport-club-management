import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Inbox as InboxData } from '@/app/[locale]/(main)/notifications/actions'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import PushPanel from '@/components/notifications/PushPanel'
import type { PushState } from '@/lib/web-push'

/* The bell for everybody (ADR 0086) and the switch for push (ADR 0088). Server and browser are fakes. */

const actions = vi.hoisted(() => ({
  getNotifications: vi.fn(),
  markAsRead: vi.fn(async () => undefined),
  markAllAsRead: vi.fn(async () => undefined),
  openNotificationAction: vi.fn(async () => undefined),
}))
const push = vi.hoisted(() => ({ testPush: vi.fn() }))
const browser = vi.hoisted(() => ({
  readPushState: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  permissionPlace: () => 'browser',
}))
vi.mock('@/app/[locale]/(main)/notifications/actions', () => actions)
vi.mock('@/app/[locale]/(main)/notifications/push-actions', () => ({
  ...push,
  isPushOn: vi.fn(),
  turnPushOn: vi.fn(),
  turnPushOff: vi.fn(),
}))
vi.mock('@/lib/web-push', () => browser)

const P = 'Notifications.push'
const GAME = '77777777-7777-4777-8777-777777777777'
const note = (id: string, over = {}) => ({
  id,
  clubId: null,
  gameId: null,
  type: 'info' as const,
  category: 'matches',
  messageKey: 'gameJoined',
  params: {},
  link: null,
  read: false,
  createdAt: '2027-01-02T00:00:00.000Z',
  ...over,
})
const TWO = [
  { clubId: 'a', clubName: 'Lions' },
  { clubId: 'b', clubName: 'Tigers' },
]
async function bell(inbox: Partial<InboxData>, clubs = TWO) {
  actions.getNotifications.mockResolvedValue({ items: [], unread: 0, pushKey: 'AQID', ...inbox })
  render(<NotificationCenter clubs={clubs} />)
  await waitFor(() => expect(actions.getNotifications).toHaveBeenCalled())
  await userEvent.click(screen.getByRole('button', { name: 'Notifications.title' }))
  await screen.findByRole('heading', { name: 'Notifications.title' })
}
const browserSays = (state: PushState) => browser.readPushState.mockResolvedValue(state)

beforeEach(() => vi.clearAllMocks())

test('a row about a game leads to the game, one about a club to that club, both read', async () => {
  const items = [
    note('1', { gameId: GAME }),
    note('2', { clubId: 'b' }),
    note('3', { read: true, gameId: GAME }),
  ]
  await bell({ items, unread: 2 })
  const games = screen.getAllByRole('link')
  expect(games.map((a) => a.getAttribute('href'))).toEqual([`/games/${GAME}`, `/games/${GAME}`])
  await userEvent.click(games[0]!)
  expect(actions.markAsRead).toHaveBeenCalledWith('1')
  await userEvent.click(screen.getByRole('button', { name: 'Notifications.title' }))
  await userEvent.click(screen.getByRole('button', { name: /Tigers/ }))
  // The server marks it read, makes the club the active one and says where to go.
  expect(actions.openNotificationAction).toHaveBeenCalledWith('2')
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a club is named only to somebody in several', async () => {
  await bell({ items: [note('2', { clubId: 'b' })], unread: 1 }, TWO.slice(1))
  expect(screen.queryByText(/Tigers/)).toBeNull()
})

test('all read at once', async () => {
  await bell({ items: [note('1'), note('2')], unread: 2 })
  expect(screen.getAllByText('Notifications.unread')).toHaveLength(2)
  await userEvent.click(screen.getByRole('button', { name: 'Notifications.markAllRead' }))
  expect(actions.markAllAsRead).toHaveBeenCalled()
  expect(screen.queryByText('Notifications.unread')).toBeNull()
})

test('empty: the button turns push on, and then is gone', async () => {
  browserSays('off')
  browser.subscribe.mockImplementation(async () => {
    browserSays('on')
    return 'on'
  })
  await bell({})
  const on = await screen.findByRole('button', { name: `${P}.turnOn` })
  expect(browser.subscribe).not.toHaveBeenCalled()
  await userEvent.click(on)
  expect(await screen.findByText(`${P}.on`)).toBeTruthy()
  expect(screen.queryByRole('button', { name: `${P}.turnOn` })).toBeNull()
})

test.each([
  ['blocked', 'blocked.browser'],
  ['homeScreen', 'homeScreen'],
  ['unsupported', 'unsupported'],
] as const)(
  '%s: it says why, without a button, in the bell and in the settings',
  async (s, key) => {
    browserSays(s)
    await bell({})
    expect(await screen.findByText(`${P}.${key}`)).toBeTruthy()
    expect(screen.queryByRole('button', { name: `${P}.turnOn` })).toBeNull()
    render(<PushPanel pushKey="AQID" />)
    await waitFor(() => expect(screen.getAllByText(`${P}.${key}`)).toHaveLength(2))
    expect(screen.queryByRole('switch', { hidden: true })).toBeNull()
  },
)

test('without keys at the server the bell offers nothing', async () => {
  await bell({ pushKey: null })
  expect(await screen.findByText('States.empty.news')).toBeTruthy()
  expect(browser.readPushState).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: `${P}.turnOn` })).toBeNull()
})

test('the switch: on, a test, off; a failure is said and it stays as it was', async () => {
  browserSays('off')
  render(<PushPanel pushKey="AQID" />)
  const knob = await screen.findByRole('switch', { name: `${P}.turnOn` })
  expect(knob).not.toBeChecked()
  expect(screen.queryByRole('button')).toBeNull()

  browser.subscribe.mockRejectedValueOnce(new Error('offline'))
  await userEvent.click(knob)
  expect(await screen.findByText(`${P}.failed`)).toBeTruthy()
  expect(knob).not.toBeChecked()

  browser.subscribe.mockImplementation(async () => {
    browserSays('on')
    return 'on'
  })
  await userEvent.click(knob)
  await waitFor(() => expect(knob).toBeChecked())
  for (const result of ['sent', 'wait', 'failed', 'gone'] as const) {
    push.testPush.mockResolvedValueOnce(result)
    if (result === 'gone') browserSays('off')
    await userEvent.click(screen.getByRole('button', { name: `${P}.test` }))
    expect(await screen.findByText(`${P}.tested.${result}`)).toBeTruthy()
  }
  // The push service no longer knew this browser.
  await waitFor(() => expect(knob).not.toBeChecked())

  browserSays('on')
  await userEvent.click(knob)
  await waitFor(() => expect(knob).toBeChecked())
  browser.unsubscribe.mockImplementation(async () => {
    browserSays('off')
    return 'off'
  })
  await userEvent.click(knob)
  await waitFor(() => expect(knob).not.toBeChecked())
  expect(browser.unsubscribe).toHaveBeenCalledOnce()
})
