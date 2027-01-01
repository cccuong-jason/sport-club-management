import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { CreateGameForm } from '@/components/games/CreateGameForm'

const gate = vi.hoisted(() => {
  let open = () => {}
  return { wait: new Promise<void>((r) => (open = r)), open: () => open() }
})
vi.mock('@/app/[locale]/(main)/games/actions', () => ({ createGameAction: vi.fn() }))
vi.mock('@/app/[locale]/(main)/games/new/actions', () => ({ venuesToPlayAction: vi.fn() }))
vi.mock('@/components/games/later-steps', async (original) => {
  await gate.wait
  return original()
})

test('on a weak connection the first step stays, and leaving meanwhile changes no address', async () => {
  history.replaceState(null, '', '/vi/games/new')
  const { unmount } = render(
    <CreateGameForm
      brand="Brand"
      sports={[{ id: 'tennis', label: 'Tennis', formats: ['open_session'], positions: false }]}
      limits={{
        capacityMin: 2,
        capacityMax: 40,
        positionMax: 11,
        cutoffMax: 72,
        cutoffDefault: 24,
        priceMax: 5_000_000,
      }}
      today="2026-12-24"
      lastDay="2027-02-21"
      defaultDate="2026-12-29"
      account={null}
      me="Lan"
      club={null}
      busy={[]}
      now={Date.parse('2026-12-24T03:00:00Z')}
    />,
  )
  const next = document.querySelector('.dock .btn-primary')!
  await userEvent.click(next)
  expect(next).toBeDisabled()
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('GameForm.title.sport')
  unmount()
  history.replaceState(null, '', '/vi/home')
  await act(async () => {
    gate.open()
    await import('@/components/games/later-steps')
    await new Promise((r) => setTimeout(r, 20))
  })
  expect(location.pathname + location.search).toBe('/vi/home')
})
