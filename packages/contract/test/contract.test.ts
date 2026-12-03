import { expect, test } from 'vitest'
import { EventInput, MoneyVnd, Problem, SeasonInput, VoteInput, buildOpenApiDocument } from '../src'

test('EventInput accepts valid event payloads', () => {
  expect(
    EventInput.parse({
      title: 'Training Night',
      type: 'training',
      date: '2026-03-24',
      startTime: '19:00',
      endTime: '21:00',
      location: 'Pitch 1',
    }),
  ).toMatchObject({ title: 'Training Night', type: 'training' })
})

test('EventInput rejects malformed times', () => {
  const r = EventInput.safeParse({
    title: 'Training Night',
    type: 'training',
    date: '2026-03-24',
    startTime: '7pm',
    endTime: '21:00',
    location: 'Pitch 1',
  })
  expect(r.success).toBe(false)
})

test('VoteInput accepts unique selections and optional other reasons', () => {
  expect(
    VoteInput.parse({
      first: 'player-1',
      firstReasons: ['leadership'],
      firstOtherReason: 'Clutch finish',
      second: 'player-2',
      secondReasons: ['assists'],
      third: 'player-3',
      thirdReasons: ['defense'],
    }),
  ).toMatchObject({ first: 'player-1', second: 'player-2', third: 'player-3' })
})

test('VoteInput rejects duplicate player selections', () => {
  const result = VoteInput.safeParse({
    first: 'player-1',
    firstReasons: [],
    second: 'player-1',
    secondReasons: [],
    third: 'player-3',
    thirdReasons: [],
  })
  expect(result.success).toBe(false)
  expect(result.error?.issues[0]?.message).toContain('Selections must be unique')
})

test('SeasonInput enforces ordering', () => {
  expect(
    SeasonInput.safeParse({ name: 'S1', startDate: '2026-08-01', endDate: '2026-06-01' }).success,
  ).toBe(false)
})

test('MoneyVnd is an integer amount of dong', () => {
  expect(MoneyVnd.safeParse(150000).success).toBe(true)
  expect(MoneyVnd.safeParse(1.5).success).toBe(false)
  expect(MoneyVnd.safeParse(-1).success).toBe(false)
})

test('Problem requires a machine code', () => {
  expect(Problem.safeParse({ title: 'x', status: 400 }).success).toBe(false)
  expect(Problem.parse({ title: 'x', status: 400, code: 'bad_request' }).type).toBe('about:blank')
})

test('OpenAPI document lists every route with a problem+json error shape', () => {
  const doc = buildOpenApiDocument({ title: 't', version: '0' })
  expect(doc.openapi).toBe('3.0.3')
  const health = doc.paths['/health']?.get as {
    responses: Record<string, { content?: Record<string, unknown> }>
  }
  expect(health.responses['200']?.content).toHaveProperty('application/json')
  expect(health.responses['500']?.content).toHaveProperty('application/problem+json')
})
