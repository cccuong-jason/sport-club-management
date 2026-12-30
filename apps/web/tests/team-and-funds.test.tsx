import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FundsTabs } from '@/components/funds/FundsTabs'
import { TeamList } from '@/components/team/TeamList'

vi.mock('@/components/ui/tabs', async () => {
  const ReactModule = await vi.importActual<typeof React>('react')
  const TabsContext = ReactModule.createContext<{
    value: string
    setValue: (value: string) => void
  }>({
    value: 'overview',
    setValue: () => undefined,
  })

  return {
    Tabs: ({ defaultValue, children }: { defaultValue: string; children: React.ReactNode }) => {
      const [value, setValue] = ReactModule.useState(defaultValue)
      return (
        <TabsContext.Provider value={{ value, setValue }}>
          <div>{children}</div>
        </TabsContext.Provider>
      )
    },
    TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    TabsTrigger: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const context = ReactModule.useContext(TabsContext)
      return (
        <button type="button" onClick={() => context.setValue(value)}>
          {children}
        </button>
      )
    },
    TabsContent: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const context = ReactModule.useContext(TabsContext)
      return context.value === value ? <div>{children}</div> : null
    },
  }
})

vi.mock('@/components/ui/card', () => ({
  Card: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  CardHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CardTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  CardContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}))

vi.mock('@/components/team/MemberCard', () => ({
  MemberCard: ({ member }: { member: { name: string } }) => <div>{member.name}</div>,
}))

vi.mock('@/components/team/AddMemberForm', () => ({
  AddMemberForm: () => <div>Add member form</div>,
}))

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

test('TeamList lists members, filters by search, and shows the admin tools', async () => {
  const user = userEvent.setup()
  render(
    <TeamList
      isAdmin
      currentUserId="1"
      members={[
        {
          userId: '1',
          name: 'Alice',
          position: 'Goalkeeper',
          ownPosition: null,
          photoUrl: null,
          role: 'admin',
          status: 'active',
          attendance: null,
        },
        {
          userId: '2',
          name: 'Bob',
          position: 'Striker',
          ownPosition: null,
          photoUrl: null,
          role: 'member',
          status: 'active',
          attendance: null,
        },
      ]}
    />,
  )

  expect(screen.getByText('Add member form')).toBeInTheDocument()
  expect(screen.getByText('Alice')).toBeInTheDocument()
  expect(screen.getByText('Bob')).toBeInTheDocument()

  await user.type(screen.getByPlaceholderText('Team.list.searchPlaceholder'), 'goalkeeper')
  expect(screen.getByText('Alice')).toBeInTheDocument()
  expect(screen.queryByText('Bob')).not.toBeInTheDocument()

  await user.type(screen.getByPlaceholderText('Team.list.searchPlaceholder'), 'x')
  expect(screen.getByText('Team.list.noMatch')).toBeInTheDocument()
})

test('TeamList hides admin tools for regular members', () => {
  render(
    <TeamList
      isAdmin={false}
      currentUserId="2"
      members={[
        {
          userId: '2',
          name: 'Bob',
          position: null,
          ownPosition: null,
          photoUrl: null,
          role: 'member',
          status: 'active',
          attendance: null,
        },
      ]}
    />,
  )

  expect(screen.queryByText('Add member form')).not.toBeInTheDocument()
})
