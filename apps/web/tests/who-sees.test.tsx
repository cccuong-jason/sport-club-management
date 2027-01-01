import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { GoPublic } from '@/components/card/GoPublic'
import { WhoSees } from '@/components/card/WhoSees'

const saveVisibility = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/profile/card/actions', () => ({ saveVisibility }))
// jsdom knows no modal dialogs.
beforeEach(() => {
  saveVisibility.mockReset().mockResolvedValue({ success: true, code: 'cardPublic' })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})
const choice = (name: string) => screen.getByRole('button', { name: `Card.sees.${name}` })

test('private is saved without a question', async () => {
  render(<WhoSees isPublic known data={null} />)
  expect(choice('public')).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(choice('private'))
  expect(saveVisibility).toHaveBeenCalledExactlyOnceWith('private')
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('public asks once: "no" changes nothing, "yes" saves', async () => {
  render(<WhoSees isPublic={false} known={false} data={null} />)
  await userEvent.click(choice('public'))
  await userEvent.click(await screen.findByRole('button', { name: 'Card.sees.no' }))
  expect(saveVisibility).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(choice('private')).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(choice('public'))
  await userEvent.click(await screen.findByRole('button', { name: 'Card.sees.yes' }))
  expect(saveVisibility).toHaveBeenCalledExactlyOnceWith('public')
})

test('the question says what others will see, also what is only in the data, and that an old link works again', () => {
  const show = (known: boolean, data: 'level' | null) =>
    render(<GoPublic known={known} data={data} onYes={vi.fn()} onClose={vi.fn()} />)
  const { unmount } = show(true, 'level')
  const dialog = screen.getByRole('dialog', { name: 'Card.sees.ask' })
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(4)
  expect(dialog).toHaveTextContent('Card.sees.never')
  expect(dialog).toHaveTextContent('Card.sees.backKnown')
  unmount()
  show(false, null)
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  expect(screen.getByRole('dialog')).not.toHaveTextContent('Card.sees.backKnown')
})
