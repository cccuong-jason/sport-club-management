/** Payments of somebody who deleted their account (ADR 0069): a neutral label, and nothing to press. */
import { render, screen, within } from '@testing-library/react'
import { categoryLabel } from '@/components/funds/category'
import { RequestList } from '@/components/funds/RequestList'
import { MatchPaymentPanel } from '@/components/match-payments/MatchPaymentPanel'

vi.mock('@/app/[locale]/(main)/funds/actions', () => ({
  markRecordAsPaid: vi.fn(),
  sendReminders: vi.fn(),
  waive: vi.fn(),
}))
vi.mock('@/app/[locale]/(main)/match-payments/actions', () => ({
  confirmPayment: vi.fn(),
  markPaid: vi.fn(),
  rejectPayment: vi.fn(),
}))

test('a fine without its words, and dues two former members paid', () => {
  const record = { amount: 50_000, status: 'paid' as const, name: null }
  render(
    <RequestList
      isAdmin
      empty="none"
      requests={[
        { id: 'f', title: '', amount: 50_000, dueDate: null, records: [{ ...record, id: '1' }] },
        {
          id: 'd',
          title: 'Dues June',
          amount: 50_000,
          dueDate: null,
          records: [
            { ...record, id: '2' },
            { ...record, id: '3' },
            { id: '4', amount: 50_000, status: 'unpaid', name: 'Stays' },
          ],
        },
      ]}
    />,
  )
  const fine = screen.getByRole('region', { name: 'Funds.categories.penalty' })
  expect(within(fine).getByText('Funds.formerMember')).toBeInTheDocument()
  expect(within(fine).queryByRole('button')).toBeNull()
  const dues = screen.getByRole('region', { name: 'Dues June' })
  expect(within(dues).getAllByText('Funds.formerMember')).toHaveLength(2)
  expect(within(dues).getByText('Stays')).toBeInTheDocument()
})

test('a match fee of a former member is nobody\u2019s own', () => {
  render(
    <MatchPaymentPanel
      matchId="m"
      fee={100_000}
      currentUserId="me"
      isAdmin
      payments={[
        {
          id: 'p',
          userId: null,
          name: null,
          amount: 100_000,
          status: 'paid',
          reference: null,
          adminNote: null,
          requestedAt: null,
        },
      ]}
    />,
  )
  expect(screen.getByText('MatchPayments.formerMember')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'MatchPayments.iPaid' })).toBeInTheDocument()
})

test('the app names its own categories and leaves an admin\u2019s alone', () => {
  const t = ((key: string) => key) as unknown as Parameters<typeof categoryLabel>[1]
  expect(categoryLabel('penalty', t)).toBe('categories.penalty')
  expect(categoryLabel('match_fee', t)).toBe('categories.match_fee')
  expect(categoryLabel('Shirts', t)).toBe('Shirts')
  expect(categoryLabel(null, t)).toBeNull()
})
