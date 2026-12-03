import { DomainError } from '../../domain/context'

/*
 * VietQR: the NAPAS profile of the EMVCo Merchant-Presented QR code (MPM v1.1)
 * for a bank transfer to an account. The payload is a string of TLV fields
 * (2-digit id, 2-digit length, value) ending with a CRC-16 over everything
 * before it, including the CRC's own "6304" header.
 */

const NAPAS_GUID = 'A000000727'
const SERVICE = { account: 'QRIBFTTA', card: 'QRIBFTTC' } as const
const CURRENCY_VND = '704'
/** EMVCo 62/08 "purpose of transaction": ans, up to 25 characters. */
export const VIETQR_PURPOSE_MAX = 25

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), as 4 uppercase hex digits. */
export function crc16(input: string): string {
  let crc = 0xffff
  for (let i = 0; i < input.length; i++) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

function tlv(id: string, value: string): string {
  if (value.length > 99) throw new DomainError('validation_failed', `QR field ${id} is too long`)
  return id + String(value.length).padStart(2, '0') + value
}

/** Folds Vietnamese text to the printable ASCII banks and QR fields accept. */
export function toAsciiTransferText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\u0111/g, 'd')
    .replace(/\u0110/g, 'D')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export type VietQrInput = {
  /** 6-digit NAPAS acquirer id of the receiving bank. */
  bankBin: string
  accountNumber: string
  /** Integer VND. Omit for a static code where the payer types the amount. */
  amount?: number | null
  /** Transfer content (reference code). Accents are folded; at most 25 characters. */
  purpose?: string | null
  /** Account (default) or card number. */
  service?: keyof typeof SERVICE
}

/** Builds the EMVCo/NAPAS VietQR payload to render as a QR code. */
export function buildVietQr(input: VietQrInput): string {
  if (!/^\d{6}$/.test(input.bankBin)) {
    throw new DomainError('validation_failed', 'Bank BIN must be 6 digits')
  }
  if (!/^[0-9A-Za-z]{1,19}$/.test(input.accountNumber)) {
    throw new DomainError('validation_failed', 'Account number must be 1-19 letters or digits')
  }
  const amount = input.amount ?? null
  if (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0 || amount >= 1e13)) {
    throw new DomainError('validation_failed', 'Amount must be a positive whole number of VND')
  }
  const purpose = input.purpose ? toAsciiTransferText(input.purpose) : ''
  if (purpose.length > VIETQR_PURPOSE_MAX) {
    throw new DomainError('validation_failed', `Purpose is longer than ${VIETQR_PURPOSE_MAX}`)
  }

  const beneficiary = tlv('00', input.bankBin) + tlv('01', input.accountNumber)
  const merchant =
    tlv('00', NAPAS_GUID) + tlv('01', beneficiary) + tlv('02', SERVICE[input.service ?? 'account'])
  const body =
    tlv('00', '01') +
    // 12 = dynamic (one code per transaction, amount fixed); 11 = static.
    tlv('01', amount !== null ? '12' : '11') +
    tlv('38', merchant) +
    tlv('53', CURRENCY_VND) +
    (amount !== null ? tlv('54', String(amount)) : '') +
    tlv('58', 'VN') +
    (purpose ? tlv('62', tlv('08', purpose)) : '')
  const withHeader = body + '6304'
  return withHeader + crc16(withHeader)
}

/** Splits a TLV string into its fields (one level). Throws on malformed input. */
export function parseTlv(payload: string): Map<string, string> {
  const out = new Map<string, string>()
  let i = 0
  while (i < payload.length) {
    const id = payload.slice(i, i + 2)
    const len = Number(payload.slice(i + 2, i + 4))
    if (!/^\d{2}$/.test(id) || !Number.isInteger(len) || i + 4 + len > payload.length) {
      throw new DomainError('validation_failed', 'Malformed QR payload')
    }
    out.set(id, payload.slice(i + 4, i + 4 + len))
    i += 4 + len
  }
  return out
}

/** True when the payload ends with a correct CRC over the rest. */
export function hasValidCrc(payload: string): boolean {
  if (payload.length < 8 || payload.slice(-8, -4) !== '6304') return false
  return crc16(payload.slice(0, -4)) === payload.slice(-4)
}
