import { CITY } from '@/components/landing/art'
import { COURTS, lightCourts, WIDE_ONLY } from '@/lib/courts'
import { FINDER_SPORTS } from '@/lib/finder'

const games = (...sports: string[]) => sports.map((sport, i) => ({ sport, id: `${sport}${i}` }))
const lit = (...sports: string[]) =>
  Object.fromEntries([...lightCourts(games(...sports))].map(([court, g]) => [court, g.id]))

describe('which game lights which court (ADR 0081)', () => {
  test('each court shows the soonest game of its sport', () => {
    expect(lit('tennis', 'badminton', 'tennis')).toEqual({
      tennis: 'tennis0',
      badminton: 'badminton1',
    })
    expect(lit()).toEqual({})
  })
  test('football has two courts and lends them to futsal, badminton its one to table tennis', () => {
    expect(lit('futsal', 'football', 'football')).toEqual({
      'football-1': 'futsal0',
      'football-2': 'football1',
    })
    expect(lit('table_tennis', 'badminton')).toEqual({ badminton: 'table_tennis0' })
  })
  test('the soonest football game is on the court that every picture has', () => {
    expect(Object.keys(lit('football'))).toEqual(['football-1'])
    expect(COURTS.at(-1)!.id).toBe(WIDE_ONLY)
  })
  test('a sport without a court lights nothing and breaks nothing', () => {
    expect(lit('other', 'tennis')).toEqual({ tennis: 'tennis1' })
  })
  test('every sport has a court, and every court a place in both pictures but the one', () => {
    const sports = COURTS.flatMap((c) => [...c.sports] as string[])
    for (const sport of FINDER_SPORTS) expect(sports).toContain(sport)
    for (const { id } of COURTS) {
      expect(CITY.wide.courts[id], id).toBeDefined()
      expect(CITY.tall.courts[id] !== undefined, id).toBe(id !== WIDE_ONLY)
    }
  })
})
