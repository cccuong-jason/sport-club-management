import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { factsOf, levelOf, levelPhrase, type MatchT } from '@/components/match/card-text'
import { GameAction } from '@/components/match/GameAction'
import { GameCard } from '@/components/match/GameCard'
import { LevelMark } from '@/components/match/LevelMark'
import { rowLayout, ShirtLine, shirtsOf } from '@/components/match/Shirts'

const count = (shirts: string[], kind: string) => shirts.filter((s) => s === kind).length
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${Object.values(values).join('-')}` : key) as unknown as MatchT

describe('a shirt per place', () => {
  test('exactly the real numbers: taken, the viewer, open', () => {
    const open = shirtsOf({ taken: 3, capacity: 10, mine: 'next' })
    expect([count(open, 'taken'), count(open, 'next'), count(open, 'open')]).toEqual([3, 1, 6])
    // The viewer's own place is one of the taken ones, never one more.
    const joined = shirtsOf({ taken: 3, capacity: 4, mine: 'in' })
    expect([count(joined, 'taken'), count(joined, 'in'), count(joined, 'open')]).toEqual([2, 1, 1])
    expect(shirtsOf({ taken: 4, capacity: 4, mine: null })).toEqual(Array(4).fill('taken'))
    // Unknown capacity: nobody is said to be missing.
    expect(count(shirtsOf({ taken: 6, capacity: null, mine: null }), 'open')).toBe(0)
  })

  test('every game core allows has all its shirts on the button, large enough to tell apart', () => {
    for (let capacity = 2; capacity <= 40; capacity++) {
      const { rows, cols } = rowLayout(capacity)
      expect(rows * cols, `${capacity} shirts`).toBeGreaterThanOrEqual(capacity)
      expect(rows, `${capacity} rows`).toBeLessThanOrEqual(3)
      // 214px is the button's inside on the narrowest card.
      expect(214 / cols, `${capacity} wide`).toBeGreaterThanOrEqual(15)
    }
  })

  test('on a hero the line is one picture with the numbers in words', () => {
    render(<ShirtLine places={{ taken: 3, capacity: 5, mine: 'next' }} label="3 of 5" you="You" />)
    const row = screen.getByRole('img', { name: '3 of 5' })
    expect(row.querySelectorAll('[data-shirt]')).toHaveLength(5)
    expect(row.querySelectorAll('[data-shirt=next]')).toHaveLength(1)
  })
})

describe('the action is the shirts and the count', () => {
  const draw = (c: Partial<Parameters<typeof GameAction>[0]['count'] & object>, note?: string) => {
    const { container } = render(
      <GameAction count={{ taken: 0, capacity: 10, mine: null, unit: 'players', ...c }} note={note}>
        Join
      </GameAction>,
    )
    const kinds = [...container.querySelectorAll('[data-shirt]')].map((s) =>
      s.getAttribute('data-shirt')!,
    )
    return { container, kinds }
  }

  test.each([
    [
      'a place to take',
      { taken: 3, capacity: 4, mine: 'next' as const },
      ['taken', 'taken', 'taken', 'next'],
      '3/4',
    ],
    ['full, or a waitlist', { taken: 4, capacity: 4 }, ['taken', 'taken', 'taken', 'taken'], '4/4'],
    [
      'a held place',
      { taken: 3, capacity: 4, mine: 'in' as const },
      ['taken', 'taken', 'in', 'open'],
      '3/4',
    ],
    [
      'an offered place counts, for it is kept',
      { taken: 3, capacity: 4, mine: 'next' as const, kept: true },
      ['taken', 'taken', 'taken', 'next'],
      '4/4',
    ],
    ['unknown capacity: only who is in', { taken: 2, capacity: null }, ['taken', 'taken'], '2'],
  ])('%s', (_name, c, kinds, words) => {
    const { container, kinds: drawn } = draw(c)
    expect(drawn).toEqual(kinds)
    expect(container.querySelector('strong')).toHaveTextContent(new RegExp(`^${words}$`))
  })

  test('22 places are 22 shirts, never a number for the rest', () => {
    const { container, kinds } = draw({ taken: 9, capacity: 22 })
    expect(kinds).toHaveLength(22)
    expect(container.textContent).not.toContain('+')
    // The numbers are in words beside them, so the shirts are only a picture.
    expect(container.querySelector('[data-shirts]')).toHaveAttribute('aria-hidden', 'true')
  })

  test('how long is left stands under the action', () => {
    expect(draw({}, 'closes in 45 min').container).toHaveTextContent('Joincloses in 45 min')
  })
})

describe('the game card', () => {
  test('leaves out what is missing, and has no control of its own', () => {
    const { container } = render(
      <GameCard
        aria-label="A game"
        sport="futsal"
        sportName="Futsal"
        title="Friendly"
        time="19:30"
        venue={{ name: 'To be agreed' }}
        level={{ kind: 'any', label: 'Anyone', say: 'Every level', title: 'Level' }}
        facts={[{ label: 'Game', value: 'Friendly game' }]}
      >
        <p className="game-action">
          <GameAction count={{ taken: 0, capacity: 10, mine: null, unit: 'players' }}>
            Join
          </GameAction>
        </p>
      </GameCard>,
    )
    expect(screen.getByRole('article', { name: 'A game' })).toHaveTextContent('0/10 players')
    expect(container.querySelectorAll('dt')).toHaveLength(2)
    expect(container.querySelector('[data-level=any] .sr-only')).toHaveTextContent('Every level')
    expect(container.querySelectorAll('a, button, [tabindex]')).toHaveLength(0)
  })

  test('the drawing has no client, server or translation code', () => {
    for (const file of ['GameCard', 'GameAction', 'Shirts', 'LevelMark']) {
      const code = readFileSync(`src/components/match/${file}.tsx`, 'utf8')
      expect(code).not.toMatch(/^['"]use client/)
      expect(code).not.toMatch(/from '(next-intl|@\/i18n|@scm\/core)|use(State|Effect|Context)\(/)
    }
  })
})

describe('the level mark', () => {
  const level = (levelMin: number, levelMax: number, levelGap: number | null) =>
    levelOf({ levelMin, levelMax, levelGap }, t)

  test('says how a game compares with the viewer, or the names of its levels when nobody knows', () => {
    expect(level(2, 3, 0)).toMatchObject({ kind: 'fits', label: 'card.level.fits' })
    expect(level(3, 4, 1).kind).toBe('stronger')
    expect(level(1, 2, -2).kind).toBe('easier')
    // A game for everybody says so, whoever looks.
    expect([level(1, 5, null).kind, level(1, 5, 0).kind]).toEqual(['any', 'any'])
    expect(level(2, 4, null)).toMatchObject({
      kind: 'range',
      label: 'card.level.range levels.2-levels.4',
    })
    expect(level(3, 3, null).label).toBe('levels.3')
  })

  test('is always a drawing of its own beside the words', () => {
    const shapes = (['fits', 'stronger', 'easier', 'any', 'range'] as const).map((kind) => {
      const { container } = render(<LevelMark kind={kind} label="2" />)
      return container.querySelector('path')?.getAttribute('d')
    })
    expect(shapes.every(Boolean)).toBe(true)
    expect(new Set(shapes).size).toBe(5)
  })

  test('has the whole sentence, with the levels by name', () => {
    expect(level(1, 2, -2).say).toBe('Card.level.say.easier card.level.span levels.1-levels.2')
    expect(levelPhrase({ levelMin: 2, levelMax: 4, levelGap: null }, t)).toContain(
      'levels.2-levels.4',
    )
  })
})

describe('the facts beside the level', () => {
  const facts = (over: Partial<Parameters<typeof factsOf>[0]> = {}) =>
    factsOf(
      { kind: 'Friendly', fillIn: false, openPositions: [], hostReliability: null, ...over },
      t,
    ).map((f) => f.value)
  const rate = { kind: 'rate', percent: 96 } as Parameters<typeof factsOf>[0]['hostReliability']

  test('positions wanted come first, two at most, with all of them in words', () => {
    expect(facts({ openPositions: ['gk'], hostReliability: rate })).toEqual([
      'Friendly',
      'positions.gk',
    ])
    const [wanted] = factsOf(
      {
        kind: 'Players wanted',
        fillIn: true,
        openPositions: ['gk', 'df', 'mf'],
        hostReliability: null,
      },
      t,
    )
    expect(wanted).toMatchObject({
      value: 'positions.gk, positions.df',
      say: 'positions.gk, positions.df, positions.mf',
    })
  })

  test("then the host's record, when there is one", () => {
    expect(facts({ hostReliability: rate })[1]).toBe('card.host.onTime 96')
    expect(facts({ hostReliability: { kind: 'never_cancelled', hosted: 4 } })[1]).toBe(
      'card.host.neverCancelled',
    )
  })

  test('else nothing: a new host is not labelled', () => {
    expect(facts({ hostReliability: { kind: 'new' } })).toEqual(['Friendly'])
    expect(facts()).toEqual(['Friendly'])
  })
})
