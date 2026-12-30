import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { existsSync, readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { CARD_SPORTS, SPORT_POSITIONS } from '@scm/contract'
import { courtOf } from '@/components/profile/court'
import { CourtPicker, type CourtSport } from '@/components/profile/CourtPicker'
import { groundStyle } from '@/components/profile/ground'
import { Medals } from '@/components/profile/Medals'
import { FlatBall } from '@/components/profile/FlatBall'
import { positionIcon } from '@/components/profile/positions'
import { ProfileForm } from '@/components/profile/ProfileForm'
import { matchSign } from '@/components/profile/signs'
import { SkillsPanel } from '@/components/profile/SkillsPanel'
import { SportThing } from '@/components/profile/SportThing'
import { ICONS } from '@/components/icons/icons'
import { birthdayOf } from '@/lib/birthday'
import { cornersOf, outline, scoredSkills } from '@/lib/skill-shape'
import en from '@/messages/en.json'

const updateProfile = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/profile/actions', () => ({ updateProfile }))

describe('the shape of the skills', () => {
  const rows = [
    { attribute: 'pace', value: 3 },
    { attribute: 'shooting', value: 4.6 },
    { attribute: 'passing', value: null },
    { attribute: 'dribbling', value: 4.6 },
    { attribute: 'stamina', value: 1 },
  ]

  test('only what has a score is a corner; the best is first, a tie keeps the order', () => {
    expect(scoredSkills(rows).map((s) => s.attribute)).toEqual([
      'shooting',
      'pace',
      'dribbling',
      'stamina',
    ])
    expect(scoredSkills([{ attribute: 'pace', value: null }])).toEqual([])
  })

  test.each([3, 4, 5, 6])('%i corners: the best at the top, all as far from the middle', (n) => {
    const corners = cornersOf(
      Array.from({ length: n }, (_, i) => ({ attribute: `a${i}`, value: 5 - i / 2 })),
    )
    expect(corners[0]).toMatchObject({ x: 0, y: -1, best: true, side: 'above' })
    expect(corners.filter((c) => c.best)).toHaveLength(1)
    for (const c of corners) expect(Math.hypot(c.x, c.y)).toBeCloseTo(1, 2)
    expect(outline(corners, () => 1).split(' ')).toHaveLength(n)
  })

  const panel = (skills: { attribute: string; value: number }[]) =>
    render(
      <SkillsPanel
        sport="football"
        title="Skills"
        lead="Best"
        skills={skills}
        nameOf={(a) => `the ${a}`}
        valueOf={(v) => v.toFixed(1)}
        sayValue={(v) => `${v.toFixed(1)} out of 5`}
      >
        <p>words</p>
      </SkillsPanel>,
    )

  test('three scores are a list with a name and a score each; the drawing is not read', () => {
    const { container } = panel(scoredSkills(rows.slice(0, 4)))
    const items = within(screen.getByRole('list', { name: 'Skills' })).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('the shooting')
    expect(items[0]).toHaveTextContent('4.6 out of 5')
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  test('two scores make no shape: both are said in words', () => {
    const { container } = panel([
      { attribute: 'passing', value: 4.2 },
      { attribute: 'pace', value: 3 },
    ])
    expect(screen.queryByRole('list')).toBeNull()
    expect(container.querySelector('.skills-rest')).toHaveTextContent('the pace 3.0')
    expect(container.querySelector('.skills-picture svg')).not.toBeNull()
  })

  test('none: no number at all', () => {
    const { container } = panel([])
    expect(container.textContent).toBe('Skillswords')
  })
})

test('a medal earned over all sports says so', () => {
  render(
    <Medals
      label="Medals"
      medals={[
        { id: 'matches10', label: '10', note: 'all' },
        { id: 'new', label: 'new' },
      ]}
    />,
  )
  const [first, second] = screen.getAllByRole('listitem')
  expect(first).toHaveTextContent('10all')
  expect(second).toHaveTextContent('new')
})

test('match medals carry the ball of their sport; those of all sports carry none', () => {
  const { container } = render(
    <Medals
      label="Medals"
      medals={[
        { id: 'matches10', label: '10', sport: 'badminton' },
        { id: 'matches100', label: '100', note: 'all' },
        { id: 'punctual', label: 'on time', sport: 'badminton' },
      ]}
    />,
  )
  const signs = [...container.querySelectorAll('.medal-sign')].map((e) => e.getAttribute('d'))
  expect(signs).toEqual([matchSign('badminton'), ICONS.trophy, ICONS.time])
  // Football and futsal share a ball; nobody else has it.
  const own = CARD_SPORTS.map(matchSign)
  expect(new Set(own).size).toBe(CARD_SPORTS.length - 1)
  expect(own).not.toContain(ICONS.trophy)
})

test('the volleyball has curved panels, beside its name and over the net', () => {
  for (const drawn of [
    <FlatBall key="b" sport="volleyball" />,
    <SportThing key="t" sport="volleyball" />,
  ]) {
    const { container, unmount } = render(drawn)
    expect(container.querySelectorAll('.seam-thin')).toHaveLength(3)
    unmount()
  }
})

describe('every sport of a card', () => {
  test.each(CARD_SPORTS)('%s has colours, a court and a drawing for each position', (sport) => {
    const css = readFileSync('src/styles/tokens.css', 'utf8')
    for (const value of Object.values(groundStyle(sport)))
      for (const [, name] of String(value).matchAll(/var\(--([\w-]+)\)/g))
        expect(css, name).toContain(`--${name}:`)
    const { places } = courtOf(sport)
    expect(places.map((p) => p.id)).toEqual([...SPORT_POSITIONS[sport]])
    for (const p of places) {
      expect(existsSync(`public${positionIcon(sport, p.id)}`), p.id).toBe(true)
      expect(Object.keys(en.PlayerCard.positions)).toContain(p.id)
      expect(p.x).toBeGreaterThan(10)
      expect(p.x).toBeLessThan(90)
    }
  })
  test('an unknown sport has football’s colours', () =>
    expect(groundStyle('chess')).toEqual(groundStyle('football')))
})

test.each([
  [['', '', ''], null],
  [['5', '9', '1998'], '1998-09-05'],
  [['29', '2', '2000'], '2000-02-29'],
  [['30', '2', '2000'], undefined],
  [['5', '', '1998'], undefined],
  [['5', '9', '98'], undefined],
  [['1', '1', '1899'], undefined],
  [['31', '12', '2026'], undefined],
] as const)('a birthday from %j', ([d, m, y], expected) => {
  expect(birthdayOf(d, m, y, new Date('2026-12-30T00:00:00Z'))).toBe(expected)
})

const sport = (id: 'football' | 'volleyball', patch: Partial<CourtSport> = {}): CourtSport => {
  const { places, lines, rows } = courtOf(id)
  return {
    id,
    name: id,
    ball: null,
    colors: {},
    lines,
    rows,
    places: places.map((p) => ({ ...p, label: p.id, icon: '' })),
    saved: [],
    unshared: false,
    ...patch,
  }
}

describe('the court picker', () => {
  test('one radio group for each sport, moved through with the arrows', async () => {
    render(<CourtPicker sports={[sport('volleyball', { saved: ['setter'] }), sport('football')]} />)
    const group = screen.getByRole('group', { name: /volleyball/ })
    expect(within(group).getAllByRole('radio')).toHaveLength(6)
    expect(screen.queryByRole('radio', { name: 'GK' })).toBeNull()
    const setter = within(group).getByRole('radio', { name: 'setter' })
    expect(setter).toBeChecked()
    setter.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(within(group).getByRole('radio', { name: 'libero' })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'football' }))
    expect(screen.getByRole('radio', { name: 'GK' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'football' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('several saved ones: none is chosen, and what is saved is said', () => {
    render(<CourtPicker sports={[sport('football', { saved: ['GK', 'MID'] })]} />)
    for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked()
    expect(screen.getByText(/Profile\.info\.several/)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  test('one that was the player’s own to see is shared only when they say so', () => {
    render(<CourtPicker sports={[sport('football', { saved: ['GK'], unshared: true })]} />)
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(screen.getByText('Profile.info.positionPrivate')).toBeInTheDocument()
  })
})

describe('the information form', () => {
  const user = {
    name: 'Minh Khoa',
    email: 'khoa@example.com',
    position: 'Any side',
    phoneNumber: null,
    dateOfBirth: '1996-05-04',
    photoUrl: null,
  }
  beforeEach(() => updateProfile.mockReset())

  test('one button saves all of it, sports that are not open too; a refusal keeps what was typed', async () => {
    updateProfile.mockResolvedValue({ success: false, code: 'profileBirthdayInvalid' })
    render(
      <ProfileForm
        user={user}
        sport="football"
        figure={null}
        sports={[sport('football', { saved: ['MID'] }), sport('volleyball', { saved: ['libero'] })]}
      />,
    )
    const year = screen.getByLabelText('Profile.info.year')
    expect(year).toHaveValue('1996')
    expect(screen.getByLabelText('Profile.info.day')).toHaveValue('4')
    await userEvent.clear(year)
    await userEvent.type(year, '96')
    await userEvent.click(screen.getByRole('radio', { name: 'FWD' }))
    await userEvent.click(screen.getByRole('button', { name: 'Profile.info.save' }))
    const data = Object.fromEntries(updateProfile.mock.calls[0]![0] as FormData)
    expect(data).toMatchObject({
      name: 'Minh Khoa',
      day: '4',
      month: '5',
      year: '96',
      'position.football': 'FWD',
      'position.volleyball': 'libero',
    })
    expect(data).not.toHaveProperty('removeNote')
    expect(year).toHaveValue('96')
    expect(screen.getByRole('link', { name: 'Profile.info.figureOpen' })).toHaveAttribute(
      'href',
      expect.stringContaining('/profile/figure'),
    )
  })
})
