import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { SepayWebhookBody } from '@scm/contract'
import type { IncomingTransaction } from './domain/reconciliation'

/**
 * A payment provider that reports bank transactions on a club's own receiving
 * account (ADR 0015: money goes straight to the payee; we only read the
 * notifications). One adapter per provider; SePay is the first.
 */
export interface PaymentProvider {
  readonly name: string
  /** True when the request carries the club's key (compared by hash, constant time). */
  authenticate(authorization: string | null | undefined, keyHash: string | null): boolean
  /** Validates the provider's body and normalises it. Throws ZodError when malformed. */
  parse(body: unknown): IncomingTransaction
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** A new random API key (256 bits, URL-safe). Shown to the club admin once. */
export function newApiKey(): string {
  return randomBytes(32).toString('base64url')
}

function equalHashes(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

/** SePay's transactionDate is "YYYY-MM-DD HH:mm:ss" in Vietnam time (UTC+7, no DST). */
export function parseSepayDate(value: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(value.trim())
  const d = m ? new Date(`${m[1]}T${m[2]}+07:00`) : new Date(Number.NaN)
  if (Number.isNaN(d.getTime())) throw new RangeError('Unrecognised SePay transactionDate')
  return d
}

/**
 * SePay (https://docs.sepay.vn): the club configures a webhook to
 * /v1/webhooks/sepay/{clubId} with "API Key" authentication and the key we
 * issued; SePay then sends `Authorization: Apikey <key>`. Retries reuse the
 * same `id`, which we store uniquely, so delivery is idempotent.
 */
export const sepayProvider: PaymentProvider = {
  name: 'sepay',
  authenticate(authorization, keyHash) {
    if (!keyHash || !authorization) return false
    const m = /^apikey\s+(\S+)\s*$/i.exec(authorization)
    if (!m) return false
    return equalHashes(hashApiKey(m[1]!), keyHash)
  },
  parse(body) {
    const b = SepayWebhookBody.parse(body)
    return {
      provider: 'sepay',
      providerTxId: String(b.id),
      direction: b.transferType,
      amount: b.transferAmount,
      content: [b.content, b.description].filter(Boolean).join(' | '),
      providerCode: b.code || null,
      accountNumbers: [b.accountNumber, b.subAccount].filter((a): a is string => !!a),
      occurredAt: parseSepayDate(b.transactionDate),
    }
  },
}
