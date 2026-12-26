import type * as ReactDom from 'react-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useFormStatus } from 'react-dom'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { ThemeToggle } from '@/components/landing/ThemeToggle'

test('LanguageSwitcher links to each language and marks the current one', async () => {
  globalThis.__TEST_INTL__.locale = 'en'
  render(await LanguageSwitcher({}))
  expect(screen.getByRole('link', { name: /Shell\.language\.vi/ })).toHaveAttribute('href', '/vi')
  expect(screen.getByRole('link', { name: /Shell\.language\.en/ })).toHaveAttribute(
    'aria-current',
    'true',
  )
})

test('LanguageSwitcher highlights the active Vietnamese locale', async () => {
  globalThis.__TEST_INTL__.locale = 'vi'

  render(await LanguageSwitcher({}))

  expect(screen.getByRole('link', { name: /Shell\.language\.vi/ })).toHaveClass('font-bold')
})

test('LanguageSwitcher keeps what a visitor chose', async () => {
  render(await LanguageSwitcher({ query: '?sport=tennis' }))
  expect(screen.getByRole('link', { name: /Shell\.language\.en/ })).toHaveAttribute(
    'href',
    '/en?sport=tennis',
  )
})

test('ThemeToggle flips from light to dark and back', async () => {
  const user = userEvent.setup()
  render(<ThemeToggle label="Theme" />)

  await user.click(screen.getByRole('button', { name: 'Theme' }))
  expect(globalThis.__TEST_THEME__.setTheme).toHaveBeenCalledWith('dark')

  globalThis.__TEST_THEME__.theme = 'dark'
  render(<ThemeToggle label="Theme" />)
  await user.click(screen.getAllByRole('button', { name: 'Theme' })[1])

  expect(globalThis.__TEST_THEME__.setTheme).toHaveBeenLastCalledWith('light')
})

vi.mock('react-dom', async () => ({
  ...(await vi.importActual<typeof ReactDom>('react-dom')),
  useFormStatus: vi.fn(() => ({ pending: false })),
}))

test('RemoveMemberButton blocks submit when confirmation is declined', async () => {
  const RemoveMemberButton = (await import('@/components/RemoveMemberButton')).default
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

  render(<RemoveMemberButton memberName="Alex" removeAction={vi.fn()} />)

  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  fireEvent(screen.getByRole('button', { name: 'Remove' }), event)

  expect(confirmSpy).toHaveBeenCalledWith('Are you sure you want to remove Alex from the team?')
  expect(event.defaultPrevented).toBe(true)
  confirmSpy.mockRestore()
  consoleSpy.mockRestore()
})

test('RemoveMemberButton shows a pending label while submitting', async () => {
  ;(useFormStatus as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce({ pending: true })
  const RemoveMemberButton = (await import('@/components/RemoveMemberButton')).default
  const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

  render(<RemoveMemberButton memberName="Alex" removeAction={vi.fn()} />)

  expect(screen.getByRole('button', { name: 'Removing...' })).toBeDisabled()
  consoleSpy.mockRestore()
})
