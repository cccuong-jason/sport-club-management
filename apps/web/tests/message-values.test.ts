import { describe, expect, it } from 'vitest'
import { formatDateTime, formatVnd } from '@/lib/format'
import { messageValues } from '@/lib/message-values'

describe('messageValues', () => {
  const at = '2026-12-14T11:30:00.000Z'

  it('formats instants (`*At`) in the reader locale, Vietnam time', () => {
    const vi = messageValues({ appealClosesAt: at }, 'vi')
    expect(vi.appealClosesAt).toBe(formatDateTime(at, 'vi'))
    expect(vi.appealClosesAt).toContain('18:30')
    expect(messageValues({ appealClosesAt: at }, 'en').appealClosesAt).toBe(
      formatDateTime(at, 'en'),
    )
  })

  it('defaults to Vietnamese', () => {
    expect(messageValues({ dueAt: at }).dueAt).toBe(formatDateTime(at, 'vi'))
  })

  it('formats amounts as VND, as before', () => {
    expect(messageValues({ depositAmount: 200000, amount: 5000 })).toEqual({
      depositAmount: formatVnd(200000),
      amount: formatVnd(5000),
    })
  })

  it('passes everything else through', () => {
    const v = {
      appealClosesAt: '',
      startsAt: 'tomorrow',
      dateAt: '2026-12-14',
      badAt: '2026-13-45T99:99:00Z',
      notAt: 'Tuesday',
      countAt: 3,
      amount: 'n/a',
      venue: 'X',
      ourScore: 2,
    }
    expect(messageValues(v, 'en')).toEqual(v)
  })

  it('handles missing values', () => {
    expect(messageValues(undefined)).toEqual({})
  })
})
