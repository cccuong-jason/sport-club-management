import { expect, test } from 'vitest'
import { buildEventCreateInput, validateEventFormInput } from '../src/domain/events'
import { buildSeasonCreateInput, validateSeasonFormInput } from '../src/domain/seasons'
import { DomainError } from '../src/domain/context'

const ctx = { clubId: 'club-1', userId: 'user-1' }

test('buildEventCreateInput includes required club and creator context', () => {
  const result = buildEventCreateInput(
    {
      title: 'Friendly Match',
      type: 'match',
      date: '2026-03-20T12:00:00.000Z',
      startTime: '19:00',
      endTime: '21:00',
      location: 'Main Stadium',
      seasonId: 'season-1',
    },
    ctx,
  )
  expect(result).toMatchObject({
    title: 'Friendly Match',
    type: 'match',
    location: 'Main Stadium',
    clubId: 'club-1',
    createdBy: 'user-1',
    seasonId: 'season-1',
  })
  expect(result.date).toEqual(new Date('2026-03-20T12:00:00.000Z'))
})

test('buildEventCreateInput normalizes an empty season selection to null', () => {
  const result = buildEventCreateInput(
    {
      title: 'Training Night',
      type: 'training',
      date: '2026-03-21',
      startTime: '18:00',
      endTime: '20:00',
      location: 'Pitch 2',
      seasonId: '',
    },
    ctx,
  )
  expect(result.seasonId).toBeNull()
})

test('validateEventFormInput rejects invalid event data', () => {
  expect(() =>
    validateEventFormInput({
      title: 'A',
      type: 'training',
      date: 'not-a-date',
      startTime: '',
      endTime: '',
      location: 'X',
    }),
  ).toThrow(DomainError)
})

test('buildSeasonCreateInput includes club and creator context', () => {
  const result = buildSeasonCreateInput(
    { name: 'Summer 2026', startDate: '2026-06-01', endDate: '2026-08-31' },
    ctx,
  )
  expect(result).toMatchObject({ name: 'Summer 2026', clubId: 'club-1', createdBy: 'user-1' })
  expect(result.startDate).toEqual(new Date('2026-06-01'))
  expect(result.endDate).toEqual(new Date('2026-08-31'))
})

test('validateSeasonFormInput rejects an end date before the start date', () => {
  expect(() =>
    validateSeasonFormInput({ name: 'Summer', startDate: '2026-08-31', endDate: '2026-06-01' }),
  ).toThrow('End date must be on or after start date')
})

test('validateSeasonFormInput trims the name and rejects missing values', () => {
  expect(
    validateSeasonFormInput({
      name: '  Summer 2026  ',
      startDate: '2026-06-01',
      endDate: '2026-08-31',
    }).name,
  ).toBe('Summer 2026')
  expect(() =>
    validateSeasonFormInput({ name: '   ', startDate: '2026-06-01', endDate: '2026-08-31' }),
  ).toThrow('Season name is required')
})
