import { expect, test } from 'vitest'
import { eventStart } from '@/lib/event-start'

// As core stores the day of an event: midnight UTC, 07:00 in Vietnam.
const startsAt = new Date('2027-02-06')

test('an event starts at its own hour, not in the morning of its day', () => {
  expect(eventStart({ startsAt, startTime: '19:30' }).toISOString()).toBe(
    '2027-02-06T12:30:00.000Z',
  )
})

test('without an hour it counts until the end of the day in Vietnam', () => {
  expect(eventStart({ startsAt, startTime: null }).toISOString()).toBe('2027-02-06T16:59:00.000Z')
})
