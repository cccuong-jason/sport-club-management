import { describe, expect, test } from 'vitest'
import { hashApiKey, newApiKey, parseSepayDate, sepayProvider } from '../src/matches/payments'

/** Shape of a SePay webhook body, as documented at docs.sepay.vn. */
const body = {
  id: 92704,
  gateway: 'Vietcombank',
  transactionDate: '2026-12-19 17:02:12',
  accountNumber: '0011001234567',
  code: null,
  content: 'NGUYEN VAN A transfer DP7K3M9QXA5',
  transferType: 'in',
  transferAmount: 200000,
  accumulated: 19077000,
  subAccount: '',
  referenceCode: 'MBVCB.3278907687',
  description: '',
}

describe('SePay adapter', () => {
  const key = newApiKey()
  const hash = hashApiKey(key)

  test('keys are long, random and stored as a hash', () => {
    expect(key.length).toBeGreaterThanOrEqual(43)
    expect(newApiKey()).not.toBe(key)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })

  test('authenticates "Apikey <key>" against the stored hash', () => {
    expect(sepayProvider.authenticate(`Apikey ${key}`, hash)).toBe(true)
    expect(sepayProvider.authenticate(`apikey ${key}`, hash)).toBe(true)
    expect(sepayProvider.authenticate(`Apikey ${key}x`, hash)).toBe(false)
    expect(sepayProvider.authenticate(`Bearer ${key}`, hash)).toBe(false)
    expect(sepayProvider.authenticate(undefined, hash)).toBe(false)
    expect(sepayProvider.authenticate(`Apikey ${key}`, null)).toBe(false)
    expect(sepayProvider.authenticate(`Apikey ${key}`, 'abcd')).toBe(false)
  })

  test('normalises the body', () => {
    expect(sepayProvider.parse(body)).toEqual({
      provider: 'sepay',
      providerTxId: '92704',
      direction: 'in',
      amount: 200_000,
      content: 'NGUYEN VAN A transfer DP7K3M9QXA5',
      providerCode: null,
      accountNumbers: ['0011001234567'],
      occurredAt: new Date('2026-12-19T10:02:12Z'),
    })
  })

  test('keeps description and sub-account when present', () => {
    const t = sepayProvider.parse({
      ...body,
      description: 'BankAPINotify x',
      subAccount: 'VA1',
      code: 'DP1',
    })
    expect(t.content).toBe('NGUYEN VAN A transfer DP7K3M9QXA5 | BankAPINotify x')
    expect(t.accountNumbers).toEqual(['0011001234567', 'VA1'])
    expect(t.providerCode).toBe('DP1')
  })

  test('rejects malformed bodies and dates', () => {
    expect(() => sepayProvider.parse({ ...body, transferAmount: -1 })).toThrow()
    expect(() => sepayProvider.parse({ ...body, transferType: 'sideways' })).toThrow()
    expect(() => parseSepayDate('19/12/2026')).toThrow(RangeError)
    expect(parseSepayDate('2026-12-19T00:00:00')).toEqual(new Date('2026-12-18T17:00:00Z'))
  })
})
