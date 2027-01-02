import { DISCOVERY_LIMITS, type GamePublic } from '@scm/contract'
import { AREAS, placeOf } from '@/lib/cities'
import {
  choicesQuery,
  datesOf,
  defaultCity,
  findGames,
  firstDays,
  gamesQuery,
  isRead,
  isWeekend,
  newGameQuery,
  NO_CHOICES,
  parseChoices,
  signUpHref,
  sportsByGames,
  toggleDay,
  type Choices,
  type Findable,
} from '@/lib/finder'
import { daysWith } from '@/lib/finder-calendar'
import { finderDays } from '@/lib/finder-days'
import { dateStrip, dayWindow } from '@/lib/games-map'
import { returnPath } from '@/lib/return-path'
import { joinPages } from '@/lib/server/landing'
import vi_ from '@/messages/vi.json'

vi.mock('server-only', () => ({}))

const DAYS = ['2026-12-25', '2026-12-26', '2026-12-27']
const areaOf = (id: string) => AREAS.find((a) => a.id === id)!

const game = (id: string, over: Partial<Findable> = {}): Findable => ({
  id,
  sport: 'football',
  startsAt: '2026-12-25T12:00:00.000Z',
  day: '2026-12-25',
  levelMin: 1,
  levelMax: 5,
  at: { lat: 10.8, lng: 106.68 },
  area: 'phu-nhuan',
  city: 'ho-chi-minh-city',
  ...over,
})
const where = (c: Partial<Choices>) => ({
  choices: { ...NO_CHOICES, ...c },
  me: null,
  areas: AREAS,
})
const find = (games: Findable[], c: Partial<Choices>) =>
  findGames(games, 'ho-chi-minh-city', where(c))

describe('choices in the address', () => {
  test('they come back as they were, in one order', () => {
    const q = 'sport=tennis&days=2026-12-25,2026-12-27&area=quan-7&level=2'
    const c = parseChoices(
      { sport: 'tennis', days: '2026-12-27,2026-12-25', area: 'quan-7', level: '2' },
      DAYS,
      AREAS,
    )
    expect(c.city).toBe('ho-chi-minh-city')
    expect(choicesQuery(c)).toBe(`?${q}`)
    expect(choicesQuery(NO_CHOICES)).toBe('')
    expect(choicesQuery({ ...NO_CHOICES, city: 'elsewhere' })).toBe('?city=elsewhere')
  })

  test('what is not known, or a day gone by, is dropped', () => {
    expect(
      parseChoices(
        { sport: 'chess', days: '2026-12-24,x', area: '<b>', level: '9', city: 'paris' },
        DAYS,
        AREAS,
      ),
    ).toEqual(NO_CHOICES)
    expect(parseChoices({ sport: ['tennis', 'futsal'], level: '1.0' }, DAYS, AREAS)).toEqual({
      ...NO_CHOICES,
      sport: 'tennis',
    })
  })

  test('the games map gets one day or all; the form gets the first', () => {
    const c: Choices = {
      ...NO_CHOICES,
      sport: 'futsal',
      days: DAYS.slice(0, 2),
      area: 'go-vap',
      level: 4,
    }
    expect(gamesQuery(c, DAYS)).toBe('?sport=futsal&area=go-vap&level=4')
    expect(gamesQuery({ ...c, days: [DAYS[1]!] }, DAYS)).toContain('day=2026-12-26')
    expect(gamesQuery({ ...NO_CHOICES, city: 'ha-noi' }, DAYS)).toBe('?area=ha-noi')
    // "All days" of that page would leave a later one out.
    expect(gamesQuery({ ...c, days: ['2027-01-20'] }, DAYS)).toContain('&day=2027-01-20&')
    expect(gamesQuery({ ...c, days: [DAYS[1]!, '2027-01-20'] }, DAYS)).toContain('day=2026-12-26')
    expect(newGameQuery(c)).toBe('?sport=futsal&date=2026-12-25&area=go-vap&level=4')
  })

  test('a day is added in order and taken off again', () => {
    expect(toggleDay([DAYS[2]!], DAYS[0]!)).toEqual([DAYS[0], DAYS[2]])
    expect(toggleDay(DAYS, DAYS[1]!)).toEqual([DAYS[0], DAYS[2]])
  })
})

describe('what is offered first', () => {
  const week = (from: string) =>
    Array.from({ length: 7 }, (_, i) =>
      new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10),
    )
  test('today, tomorrow and the weekend ahead', () => {
    // A Friday: tomorrow is also a day of the weekend.
    expect(firstDays(week('2026-12-25'))).toEqual([
      ['2026-12-25'],
      ['2026-12-26'],
      ['2026-12-26', '2026-12-27'],
    ])
    // On a Saturday it is today and tomorrow, and still one answer of its own.
    expect(firstDays(week('2026-12-26'))).toEqual([
      ['2026-12-26'],
      ['2026-12-27'],
      ['2026-12-26', '2026-12-27'],
    ])
  })
  test('whatever day it is, one whole weekend can be picked', () => {
    for (let i = 0; i < 7; i++) {
      const now = new Date(Date.parse('2026-12-21T12:00:00+07:00') + i * 86_400_000)
      const days = finderDays(now)
      const weekends = firstDays(days).filter(isWeekend)
      expect(weekends, days[0]).toHaveLength(1)
      expect(weekends[0]!.every((d) => days.includes(d))).toBe(true)
    }
    // Sunday: this weekend is nearly over, so it is the next one.
    expect(firstDays(finderDays(new Date('2026-12-27T12:00:00+07:00')))[2]).toEqual([
      '2027-01-02',
      '2027-01-03',
    ])
  })
  test('the days are today and thirty more, in Vietnam, over the ends of months and years', () => {
    // 23:30 and 00:30 in Vietnam are the same day in UTC.
    for (const [at, first, last] of [
      ['2026-12-26T16:30:00Z', '2026-12-26', '2027-01-25'],
      ['2026-12-26T17:30:00Z', '2026-12-27', '2027-01-26'],
      ['2027-01-31T05:00:00Z', '2027-01-31', '2027-03-02'],
    ] as const) {
      const now = new Date(at)
      const days = finderDays(now)
      expect([days[0], days.at(-1), days.length]).toEqual([first, last, 31])
      // One read may span this much and no more, so the landing reads the last day by itself.
      const span = Date.parse(dayWindow(last).from) - Date.parse(dayWindow(first).from)
      expect(span / 86_400_000).toBe(DISCOVERY_LIMITS.matchMaxWindowDays)
      expect(parseChoices({ days: last }, days, AREAS).days).toEqual([last])
      const after = dateStrip(now, 32).at(-1)!
      expect(parseChoices({ days: after }, days, AREAS).days).toEqual([])
    }
  })
  test('the dates as the card shows them, never two months as one', () => {
    const text = (...days: string[]) => datesOf(days).text
    expect(datesOf(['2026-12-06'])).toEqual({ text: '6', month: true })
    expect(datesOf(['2026-12-26', '2026-12-27'])).toEqual({ text: '26\u201327', month: true })
    expect(isWeekend(['2027-01-30', '2027-01-31'])).toBe(true)
    expect(isWeekend(['2026-12-27', '2026-12-28'])).toBe(false)
    expect(datesOf(['2026-12-28', '2026-12-30'])).toEqual({ text: '28, 30', month: true })
    expect(datesOf(['2026-12-30', '2027-01-02'])).toEqual({ text: '30/12, 2/1', month: false })
    expect(text('2026-12-31', '2027-01-01')).toBe('31/12\u20131/1')
    expect(text('2026-12-26', '2026-12-27', '2027-01-02', '2027-01-03')).toBe(
      '26\u201327/12, 2\u20133/1',
    )
    // More than the line holds: the card counts them instead.
    expect(text('2026-12-26', '2026-12-28', '2026-12-30', '2027-01-02')).toBeNull()
  })
  test('the sports of the city, those with most games first', () => {
    const games = [
      game('a', { sport: 'tennis' }),
      game('b', { sport: 'tennis' }),
      game('c', { sport: 'futsal' }),
      game('d', { sport: 'volleyball', city: 'ha-noi' }),
    ]
    const sports = sportsByGames(games, 'ho-chi-minh-city')
    expect(sports.slice(0, 4)).toEqual(['tennis', 'futsal', 'football', 'badminton'])
    expect(new Set(sports).size).toBe(8)
  })
})

describe('which games suit', () => {
  test('without a choice every game suits, soonest first', () => {
    const f = find([game('b', { startsAt: '2026-12-26T12:00:00Z' }), game('a')], {})
    expect(f.fit.map((j) => j.game.id)).toEqual(['a', 'b'])
    expect(f.near).toEqual([])
    expect(f.best?.game.id).toBe('a')
  })

  test('each choice says why', () => {
    const { fit } = find([game('a', { levelMin: 2, levelMax: 3 })], {
      sport: 'football',
      days: ['2026-12-25'],
      area: 'phu-nhuan',
      level: 2,
    })
    expect(fit[0]!.no).toEqual([])
    expect(fit[0]!.yes.map((r) => 'is' in r && r.is)).toEqual(['sport', 'day', 'near', 'level'])
  })

  test('the level meets the game on either edge; the strongest pick means bands 4 and 5', () => {
    const g = game('a', { levelMin: 2, levelMax: 4 })
    expect(find([g], { level: 4 }).fit).toHaveLength(1)
    expect(find([g], { level: 1 }).best!.no).toEqual([{ not: 'level', harder: true }])
    expect(find([game('b', { levelMax: 2 })], { level: 4 }).best!.no).toEqual([
      { not: 'level', harder: false },
    ])
  })

  test('the nearest miss leads: one small difference before two, and the sport last', () => {
    const f = find(
      [
        game('sport', { sport: 'tennis' }),
        game('day', { day: '2026-12-26' }),
        game('both', { day: '2026-12-27', levelMin: 4 }),
      ],
      { sport: 'football', days: ['2026-12-25'], level: 2 },
    )
    expect(f.fit).toEqual([])
    expect(f.near.map((j) => j.game.id)).toEqual(['day', 'both'])
    // Another sport only when there is nothing of theirs.
    expect(find([game('sport', { sport: 'tennis' })], { sport: 'football' }).best!.no).toEqual([
      { not: 'sport' },
    ])
  })

  test('a game with no position is matched by its area, or says its place is not known', () => {
    const at = null
    expect(find([game('a', { at })], { area: 'phu-nhuan' }).fit[0]!.yes).toEqual([{ is: 'area' }])
    expect(find([game('a', { at })], { area: 'quan-7' }).best!.no).toEqual([{ not: 'area' }])
    const lost = game('a', { at, area: null, city: null })
    expect(find([lost], { area: 'quan-7' }).best!.no).toEqual([{ not: 'place' }])
  })

  test('a position measures from the visitor, whatever area is named', () => {
    const f = findGames([game('a')], 'ho-chi-minh-city', {
      ...where({}),
      me: { lat: 10.8, lng: 106.68 },
    })
    expect(f.fit[0]!.yes).toEqual([{ is: 'near', km: 0 }])
  })

  test('a ward or a province by its code is what lies inside it, however near the next one is', () => {
    const at = { lat: 10.8, lng: 106.68 }
    const inside = game('in', { at, ward: '27058', province: '79' })
    const beside = game('out', { at, ward: '27061', province: '79' })
    const answer = (id: string) =>
      findGames([inside, beside], null, {
        ...where({ area: id }),
        areas: [{ id, city: 'ho-chi-minh-city', ...at }],
      }).fit.map((j) => j.game.id)
    expect(answer('27058')).toEqual(['in'])
    expect(answer('79')).toEqual(['in', 'out'])
    expect(answer('01')).toEqual([])
    expect(parseChoices({ area: '27058' }, DAYS, AREAS).area).toBe('27058')
    expect(parseChoices({ area: '270' }, DAYS, AREAS).area).toBeNull()
  })
  test('another city is another answer, and none is none', () => {
    expect(find([game('a', { city: 'ha-noi' })], {}).best).toBeNull()
    expect(find([], { sport: 'tennis' })).toEqual({ fit: [], near: [], best: null })
    expect(defaultCity([])).toBe('ho-chi-minh-city')
    expect(defaultCity([game('a', { city: 'ha-noi' })])).toBe('ha-noi')
  })
})

describe('counts are never wrong', () => {
  test('of a day the read did not cover nobody says it has none', () => {
    expect(isRead('2026-12-26', null)).toBe(true)
    // Read up to noon on the 26th, Vietnam time.
    expect(isRead('2026-12-25', '2026-12-26T05:00:00Z')).toBe(true)
    expect(isRead('2026-12-26', '2026-12-26T05:00:00Z')).toBe(false)
    expect(isRead('2026-12-26', '2026-12-26T17:00:00Z')).toBe(true)
    expect(isRead('2027-01-20', '2026-12-26T05:00:00Z', ['2027-01-20'])).toBe(true)
  })

  test('pages of several reads stop where the first of them stops', () => {
    const g = (id: string, hour: number) =>
      ({ id, startsAt: `2026-12-25T${hour}:00:00.000Z` }) as GamePublic
    const cut = joinPages(
      [
        { games: [g('a', 10), g('c', 12)], more: true },
        { games: [g('b', 11), g('d', 13)], more: false },
      ],
      10,
    )
    expect(cut.games.map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(cut.until).toBe('2026-12-25T12:00:00.000Z')
    expect(joinPages([{ games: [g('a', 10)], more: false }], 10).until).toBeNull()
    expect(joinPages([{ games: [g('a', 10), g('b', 11)], more: false }], 1).until).toBe(
      '2026-12-25T10:00:00.000Z',
    )
  })
})

describe('the calendar', () => {
  test('a day is marked by the sport of its first game that suits the other choices', () => {
    const games = [
      game('late', { startsAt: '2026-12-25T14:00:00Z' }),
      game('early', { sport: 'tennis', startsAt: '2026-12-25T02:00:00Z' }),
      game('strong', { day: '2026-12-26', startsAt: '2026-12-26T12:00:00Z', levelMin: 5 }),
    ]
    const days = (c: Partial<Choices>) => [...daysWith(games, 'ho-chi-minh-city', where(c))]
    expect(days({ level: 1, days: ['2026-12-27'] })).toEqual([['2026-12-25', 'tennis']])
    expect(days({ sport: 'football' })).toEqual([
      ['2026-12-25', 'football'],
      ['2026-12-26', 'football'],
    ])
  })
})

describe('where a game is', () => {
  // Accented, as addresses are written.
  const goVap = 'G\u00f2 V\u1ea5p'
  test('a position decides the city; the district names the area', () => {
    const { lat, lng } = areaOf('go-vap')
    expect(placeOf({ location: { lat, lng }, address: null, district: goVap })).toEqual({
      city: 'ho-chi-minh-city',
      area: 'go-vap',
    })
    expect(
      placeOf({ location: { lat: 16.05, lng: 108.2 }, address: null, district: null }),
    ).toEqual({ city: 'elsewhere', area: null })
  })
  test('without one the address must name the city: many towns share a district', () => {
    expect(placeOf({ location: null, address: `12 A, ${goVap}, TP.HCM`, district: goVap })).toEqual(
      {
        city: 'ho-chi-minh-city',
        area: 'go-vap',
      },
    )
    expect(placeOf({ location: null, address: '12 A', district: goVap })).toEqual({
      city: null,
      area: null,
    })
  })
})

describe('an address the create form filled in', () => {
  test.each(AREAS.map((a) => [a.id, a]))('%s is found again', (id, area) => {
    const name = vi_.Landing.areas[id as keyof typeof vi_.Landing.areas]
    const city = area.city === 'elsewhere' ? [] : [vi_.Landing.cities[area.city]]
    const address = ['12 A', name, ...city].join(', ')
    expect(placeOf({ location: null, address, district: null })).toEqual({
      city: area.city,
      area: id,
    })
  })
})

describe('the way back after signing up', () => {
  const ORIGIN = 'https://club.example'
  test('sign-up leads on to the page the visitor asked for', () => {
    expect(signUpHref('vi', '/games?sport=tennis')).toBe(
      '/vi/sign-up?redirect_url=%2Fvi%2Fgames%3Fsport%3Dtennis',
    )
  })
  test('only a page of this app', () => {
    expect(returnPath('/vi/games?sport=tennis', ORIGIN)).toBe('/vi/games?sport=tennis')
    expect(returnPath(`${ORIGIN}/en/home`, ORIGIN)).toBe('/en/home')
    for (const bad of [
      undefined,
      ['/vi/games', '/vi'],
      'https://evil.example/vi/games',
      '//evil.example/vi',
      '/\\evil.example/vi',
      'javascript:alert(1)',
      '/api/x',
      'http://club.example/vi',
      '',
    ])
      expect(returnPath(bad, ORIGIN), String(bad)).toBeNull()
  })
})
