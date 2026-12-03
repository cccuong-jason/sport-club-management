import { describe, expect, test } from 'vitest'
import {
  buildVietQr,
  crc16,
  hasValidCrc,
  parseTlv,
  toAsciiTransferText,
} from '../src/matches/domain'

const cp = (code: number) => String.fromCodePoint(code)

/*
 * Published VietQR payloads, copied verbatim from their sources (their sample
 * purposes are third-party test data), whose CRCs check out
 * with CRC-16/CCITT-FALSE:
 * - xuannghia/vietnam-qr-pay README (static and dynamic examples)
 * - packagist chinh/vietqr README
 * - sunary/vietqr README
 * - napas-qr 1.0.4 README (with a bill number, which we do not generate)
 */
const STATIC_ACB =
  '00020101021138530010A0000007270123000697041601092576788590208QRIBFTTA53037045802VN6304AE9F'
const DYNAMIC_ACB =
  '00020101021238530010A0000007270123000697041601092576788590208QRIBFTTA53037045405100005802VN62150811Chuyen tien630453E6'
const DYNAMIC_VCB =
  '00020101021238540010A00000072701240006970436011010175956000208QRIBFTTA530370454061800005802VN62230819thanh toan don hang630470FA'
const STATIC_TCB_PURPOSE =
  '00020101021138510010A00000072701210006970407010797968680208QRIBFTTA53037045802VN62240820gen by sunary/vietqr6304BE74'
const WITH_BILL_NUMBER =
  '00020101021238530010A0000007270123000697041601092245284790208QRIBFTTA53037045405100005802VN62340107NPS68690819TRANSFER TO SOMEONE6304AC13'

describe('crc16 (CCITT-FALSE)', () => {
  test('standard check value', () => {
    expect(crc16('123456789')).toBe('29B1')
  })
  test('zero-pads to four uppercase hex digits', () => {
    expect(crc16('')).toBe('FFFF')
    expect(crc16('6304')).toMatch(/^[0-9A-F]{4}$/)
  })
  test.each([STATIC_ACB, DYNAMIC_ACB, DYNAMIC_VCB, STATIC_TCB_PURPOSE, WITH_BILL_NUMBER])(
    'published vector %# has a valid CRC',
    (v) => {
      expect(hasValidCrc(v)).toBe(true)
      expect(hasValidCrc(v.slice(0, -1) + (v.endsWith('0') ? '1' : '0'))).toBe(false)
    },
  )
  test('rejects payloads without a CRC field', () => {
    expect(hasValidCrc('0002')).toBe(false)
    expect(hasValidCrc(STATIC_ACB.replace('6304', '6305'))).toBe(false)
  })
})

describe('buildVietQr reproduces published payloads', () => {
  test('static, no amount', () => {
    expect(buildVietQr({ bankBin: '970416', accountNumber: '257678859' })).toBe(STATIC_ACB)
  })
  test('dynamic with amount and purpose', () => {
    expect(
      buildVietQr({
        bankBin: '970416',
        accountNumber: '257678859',
        amount: 10_000,
        purpose: 'Chuyen tien',
      }),
    ).toBe(DYNAMIC_ACB)
    expect(
      buildVietQr({
        bankBin: '970436',
        accountNumber: '1017595600',
        amount: 180_000,
        purpose: 'thanh toan don hang',
      }),
    ).toBe(DYNAMIC_VCB)
  })
  test('static with purpose', () => {
    expect(
      buildVietQr({ bankBin: '970407', accountNumber: '9796868', purpose: 'gen by sunary/vietqr' }),
    ).toBe(STATIC_TCB_PURPOSE)
  })
})

describe('buildVietQr fields', () => {
  const qr = buildVietQr({
    bankBin: '970436',
    accountNumber: '0011001234567',
    amount: 200_000,
    purpose: 'DP7K3M9QXA5',
    service: 'account',
  })
  const top = parseTlv(qr)

  test('EMVCo top level', () => {
    expect(top.get('00')).toBe('01')
    expect(top.get('01')).toBe('12')
    expect(top.get('53')).toBe('704')
    expect(top.get('54')).toBe('200000')
    expect(top.get('58')).toBe('VN')
    expect(parseTlv(top.get('62')!).get('08')).toBe('DP7K3M9QXA5')
    expect(hasValidCrc(qr)).toBe(true)
  })

  test('NAPAS merchant account information', () => {
    const merchant = parseTlv(top.get('38')!)
    expect(merchant.get('00')).toBe('A000000727')
    expect(merchant.get('02')).toBe('QRIBFTTA')
    const beneficiary = parseTlv(merchant.get('01')!)
    expect(beneficiary.get('00')).toBe('970436')
    expect(beneficiary.get('01')).toBe('0011001234567')
  })

  test('card service code', () => {
    const merchant = parseTlv(
      parseTlv(buildVietQr({ bankBin: '970436', accountNumber: '9704', service: 'card' })).get(
        '38',
      )!,
    )
    expect(merchant.get('02')).toBe('QRIBFTTC')
  })

  test('accents are folded to ASCII in the purpose', () => {
    // Accented sample text built from code points (no Vietnamese literals in code).
    const purpose = `X${cp(0x1ecd)}X ${cp(0x111)}X${cp(0xe1)} ${cp(0xf3)}`
    expect(toAsciiTransferText(purpose)).toBe('XoX dXa o')
    expect(toAsciiTransferText(`  ${cp(0x110)}${cp(0x1ed8)}X   A\t`)).toBe('DOX A')
    const p = parseTlv(buildVietQr({ bankBin: '970436', accountNumber: '1', purpose })).get('62')!
    expect(parseTlv(p).get('08')).toBe('XoX dXa o')
  })

  test.each([
    [{ bankBin: '97043', accountNumber: '1' }],
    [{ bankBin: '970436', accountNumber: '12-34' }],
    [{ bankBin: '970436', accountNumber: '1', amount: 0 }],
    [{ bankBin: '970436', accountNumber: '1', amount: 1.5 }],
    [{ bankBin: '970436', accountNumber: '1', purpose: 'X'.repeat(26) }],
  ])('rejects %o', (input) => {
    expect(() => buildVietQr(input)).toThrow(expect.objectContaining({ code: 'validation_failed' }))
  })

  test('parseTlv rejects malformed input', () => {
    expect(() => parseTlv('0005ab')).toThrow()
    expect(() => parseTlv('xx02ab')).toThrow()
  })
})
