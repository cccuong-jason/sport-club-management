import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import { figureMarkup } from '@/components/brand/figure-markup'
import { shirtName } from '@/components/brand/marks'
import type { Copy, Told } from '@/components/landing/view'
import { WelcomeGames } from '@/components/welcome/WelcomeGames'
import { findGames, NO_CHOICES, suitGap, welcomeHref, type FinderSport } from '@/lib/finder'
import { scrubLocation } from '@/lib/url-privacy'
import { firstStep, givenBy, nextStep, readDraft, tidyName, writeDraft } from '@/lib/welcome'

afterEach(() => sessionStorage.clear())

describe('which question comes next', () => {
  test('all four for somebody who said nothing', () => {
    expect(givenBy(NO_CHOICES)).toEqual([])
    expect(firstStep([])).toBe('sports')
    expect(nextStep('sports', [])).toBe('where')
    expect(nextStep('name', [])).toBeNull()
  })

  test('what the landing asked is not asked again; only the name is left after everything', () => {
    const some = givenBy({ ...NO_CHOICES, sport: 'tennis', level: 2 })
    expect(firstStep(some)).toBe('where')
    expect(nextStep('where', some)).toBe('name')
    const all = givenBy({ ...NO_CHOICES, sport: 'tennis', area: 'quan-1', level: 2 })
    expect(firstStep(all)).toBe('name')
  })
})

describe('the answers of this tab', () => {
  const draft = { sports: ['tennis'], level: 3 as const, name: 'Lan', figure: 3, placed: true }

  test('come back after a reload, only for the same visit', () => {
    writeDraft('?sport=tennis', draft)
    expect(readDraft('?sport=tennis')).toEqual(draft)
    expect(readDraft('')).toBeNull()
    writeDraft('', null)
    expect(readDraft('?sport=tennis')).toBeNull()
  })

  test('are dropped when they are not answers', () => {
    sessionStorage.setItem('scm-welcome', '{"from":"","sports":"x"}')
    expect(readDraft('')).toBeNull()
    sessionStorage.setItem('scm-welcome', '{')
    expect(readDraft('')).toBeNull()
  })
})

describe('the name on the shirt', () => {
  // Written by code point: Vietnamese stays out of the code (ADR 0013).
  const le = `L${String.fromCodePoint(0x1ec7)}`

  test('the given name in capitals, marks and all, smaller when longer', () => {
    expect(shirtName(`Tran ${le}`)!.text).toBe(`L${String.fromCodePoint(0x1ec6)}`)
    expect(shirtName('  ')).toBeNull()
    expect(shirtName('Khanh')!.size).toBeLessThan(shirtName('An')!.size)
    expect([...shirtName('a'.repeat(40))!.text]).toHaveLength(12)
  })

  test('a typed name is never markup', () => {
    const html = figureMarkup({ move: 'stand', sport: null, number: 7, name: '<img/onerror=x>' })
    expect(html).not.toContain('<IMG')
    expect(html).toContain('&lt;IMG')
  })

  test('forty characters at most, one space between words', () => {
    expect(tidyName(`  Lan   ${le} `)).toBe(`Lan ${le}`)
    expect([...tidyName('x'.repeat(60))]).toHaveLength(40)
  })
})

test('the way to the first questions keeps the choices, inside the app', () => {
  expect(welcomeHref('vi', NO_CHOICES, 'sign-in')).toBe('/vi/sign-in?redirect_url=%2Fvi%2Fwelcome')
  expect(welcomeHref('vi', { ...NO_CHOICES, sport: 'tennis' }, 'sign-up', 'games')).toBe(
    `/vi/sign-up?redirect_url=${encodeURIComponent('/vi/welcome?sport=tennis&to=games')}`,
  )
})

test('an area in an address reaches no analytics', () => {
  expect(scrubLocation('/vi/welcome?sport=tennis&area=quan-1&step=play')).toBe(
    '/vi/welcome?sport=tennis&step=play',
  )
})

test('the level they look for orders games, and says nothing when unknown', () => {
  expect(suitGap({ levelMin: 1, levelMax: 2 }, null)).toBeNull()
  expect(suitGap({ levelMin: 1, levelMax: 2 }, 2)).toBe(0)
  expect(suitGap({ levelMin: 4, levelMax: 5 }, 2)).toBe(2)
  expect(suitGap({ levelMin: 1, levelMax: 1 }, 4)).toBe(-3)
})

describe('the games at the end', () => {
  const game = (id: string, sport: string, hour: number, level = [1, 5]): Told => ({
    id,
    sport,
    sportName: sport,
    startsAt: `2026-12-26T${hour}:00:00Z`,
    day: '2026-12-26',
    levelMin: level[0]!,
    levelMax: level[1]!,
    at: null,
    area: null,
    city: null,
    when: 'Sat',
    whenInside: 'Sat',
  })
  const show = (games: Told[], sports: FinderSport[]) =>
    render(
      <WelcomeGames
        games={games.map((g) => ({ ...g, card: <p>{g.id}</p> }))}
        sports={sports}
        level={2}
        areas={[]}
        copy={{ isSport: '{sport}', notSport: '{sport}', notHarder: 'Harder' } as Copy}
        name="Lan"
        locale="en"
        figure={null}
        offer={null}
        home={null}
      />,
    )
  const listed = () => screen.queryAllByRole('listitem').map((li) => li.textContent)

  test('any of their sports suits', () => {
    const { fit } = findGames([game('a', 'tennis', 10), game('b', 'futsal', 11)], null, {
      choices: NO_CHOICES,
      me: null,
      areas: [],
      sports: ['tennis', 'football'],
    })
    expect(fit.map((j) => j.game.id)).toEqual(['a'])
  })

  test('three at most, each sport before a second game of one', () => {
    const f = (id: string, h: number) => game(id, 'football', h)
    show([f('a', 10), f('b', 11), f('c', 12), game('t', 'tennis', 13)], ['football', 'tennis'])
    expect(listed()).toEqual(['a', 'b', 't'])
    expect(screen.getByRole('heading')).toHaveTextContent('Welcome.games.fit')
  })

  test('near misses say what differs', () => {
    show([game('a', 'football', 10, [4, 5]), game('t', 'tennis', 11)], ['football'])
    expect(listed()).toEqual(['Hardera'])
    expect(screen.getByRole('heading')).toHaveTextContent('Welcome.games.near')
  })

  test('no game at all: open one, filled in', () => {
    show([], ['tennis'])
    expect(listed()).toEqual([])
    expect(screen.getByRole('link', { name: 'Welcome.games.open' })).toHaveAttribute(
      'href',
      '/games/new?sport=tennis&level=2',
    )
  })
})
