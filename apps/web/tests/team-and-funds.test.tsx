import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FundsTabs } from '@/components/funds/FundsTabs'
import { SEARCH_FROM, TeamList } from '@/components/team/TeamList'
import type { TeamMember } from '@/components/team/types'
import { shortNames } from '@/lib/squad'

vi.mock('@/components/team/AddMemberForm', () => ({
  AddMemberForm: () => <div>Add member form</div>,
}))

// The test browser has no modal dialogs.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}

test('FundsTabs switches between content panes', async () => {
  const user = userEvent.setup()
  render(
    <FundsTabs
      overview={<div>Overview panel</div>}
      monthly={<div>Monthly panel</div>}
      penalties={<div>Penalty panel</div>}
    />,
  )

  expect(screen.getByText('Overview panel')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Funds.tabs.monthly' }))
  expect(screen.getByText('Monthly panel')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Funds.tabs.penalties' }))
  expect(screen.getByText('Penalty panel')).toBeInTheDocument()
})

const member = (n: number, more: Partial<TeamMember> = {}): TeamMember => ({
  userId: String(n),
  name: `Player Number${n}`,
  position: 'Striker',
  ownPosition: null,
  photoUrl: null,
  role: 'member',
  status: 'active',
  attendance: null,
  ...more,
})

test('TeamList shows a shirt each that opens the person, and lets an admin add one', async () => {
  const user = userEvent.setup()
  render(
    <TeamList
      isAdmin
      members={[
        member(1, { name: 'Tran Alice' }),
        member(2, { name: 'Le Bob', attendance: 'going' }),
        member(3, { name: 'Asks Tojoin', status: 'pending_approval' }),
      ]}
    />,
  )
  expect(screen.getByRole('link', { name: /Tran Alice/ })).toHaveAttribute('href', '/team/1')
  expect(screen.getByRole('link', { name: /Le Bob, Team.attendance.going/ })).toBeInTheDocument()
  // Requests to join are a panel of their own on the page.
  expect(screen.queryByText('Asks Tojoin')).not.toBeInTheDocument()
  // A small team is seen at a glance.
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  expect(screen.queryByText('Add member form')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Team.hero.addMember' }))
  expect(screen.getByText('Add member form')).toBeInTheDocument()
})

test('TeamList searches a big team by name and position', async () => {
  const user = userEvent.setup()
  render(
    <TeamList
      isAdmin={false}
      members={[
        member(0, { name: 'Tran Alice', position: 'Goalkeeper' }),
        ...Array.from({ length: SEARCH_FROM - 1 }, (_, i) => member(i + 1)),
      ]}
    />,
  )
  const search = screen.getByPlaceholderText('Team.list.searchPlaceholder')
  await user.type(search, 'goalkeeper')
  expect(screen.getAllByRole('link')).toHaveLength(1)
  expect(screen.getByRole('link', { name: /Tran Alice/ })).toBeInTheDocument()
  await user.type(search, 'x')
  expect(screen.getByText('Team.list.noMatch')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Team.hero.addMember' })).not.toBeInTheDocument()
})

test('two people with one given name keep the word before it', () => {
  expect(shortNames(['Tran Van Nam', 'Le Hoang Nam', 'Pham Chi', 'Bo'])).toEqual([
    'Van Nam',
    'Hoang Nam',
    'Chi',
    'Bo',
  ])
})
