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
import { SportThing } from '@/components/profile/SportThing'
import { ICONS } from '@/components/icons/icons'
import { birthdayFrom, typedBirthday } from '@/lib/birthday'
import en from '@/messages/en.json'

const updateProfile = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/profile/actions', () => ({ updateProfile }))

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
  ['', null],
  ['  ', null],
  ['5/9/1998', '1998-09-05'],
  ['29/02/2000', '2000-02-29'],
  ['30/02/2000', undefined],
  ['5//1998', undefined],
  ['5/9/98', undefined],
  ['01/01/1899', undefined],
  ['31/12/2026', undefined],
  ['1998-09-05', undefined],
])('a birthday from %j', (text, expected) => {
  expect(birthdayFrom(text, new Date('2026-12-30T00:00:00Z'))).toBe(expected)
})

test.each([
  // One key after another, digits only.
  ['05', '0', '05/'],
  ['05/09', '05/0', '05/09/'],
  ['05/09/1998', '05/09/199', '05/09/1998'],
  // With their own signs, pasted at once, and as a browser fills it in.
  ['5/', '5', '5/'],
  ['5-9-1998', '', '5/9/1998'],
  ['05//', '05/', '05/'],
  ['05091998', '', '05/09/1998'],
  ['1998-09-05', '', '05/09/1998'],
  // Deleting adds nothing back.
  ['05', '05/', '05'],
])('typing %j after %j shows %j', (next, before, shown) => {
  expect(typedBirthday(next, before)).toBe(shown)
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
        figure={null}
        sports={[sport('football', { saved: ['MID'] }), sport('volleyball', { saved: ['libero'] })]}
      />,
    )
    const born = screen.getByLabelText('Profile.info.birthday')
    expect(born).toHaveValue('04/05/1996')
    const save = screen.getByRole('button', { name: 'Profile.info.save' })
    await userEvent.clear(born)
    await userEvent.type(born, '300299')
    await userEvent.click(save)
    // A day that never was is said at the field, and nothing is sent.
    expect(updateProfile).not.toHaveBeenCalled()
    expect(born).toHaveFocus()
    expect(born).toBeInvalid()
    expect(screen.getByRole('alert')).toHaveTextContent('Profile.info.birthdayWrong')
    await userEvent.clear(born)
    await userEvent.type(born, '06051996')
    expect(born).toBeValid()
    await userEvent.click(screen.getByRole('radio', { name: 'FWD' }))
    await userEvent.click(save)
    const data = Object.fromEntries(updateProfile.mock.calls[0]![0] as FormData)
    expect(data).toMatchObject({
      name: 'Minh Khoa',
      dateOfBirth: '06/05/1996',
      'position.football': 'FWD',
      'position.volleyball': 'libero',
    })
    expect(data).not.toHaveProperty('removeNote')
    expect(born).toHaveValue('06/05/1996')
    expect(screen.getByRole('link', { name: 'Profile.info.figureOpen' })).toHaveAttribute(
      'href',
      expect.stringContaining('/profile/figure'),
    )
  })
})
