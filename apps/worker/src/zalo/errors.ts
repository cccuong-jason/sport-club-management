import { z } from 'zod'
import { TransportError, type TransportErrorKind } from '@scm/core'
import errorsJson from '../../config/zalo-transport-errors.json'

/*
 * Classifies what zca-js throws (ZaloApiError with a numeric code, or a message such as
 * "Request failed with status code 429") into the transport's error kinds. Codes live in
 * config/zalo-transport-errors.json; anything unknown is transient (a few in a row pause
 * the transport). Messages are never copied into a TransportError: they may echo request
 * data. Only the kind and a provider code travel on.
 */

export const ZaloErrorRules = z.object({
  notFound: z.array(z.number().int()),
  blocked: z.array(z.number().int()),
  rateLimited: z.array(z.number().int()),
  authExpired: z.array(z.number().int()),
  httpRateLimited: z.array(z.number().int()),
  httpAuthExpired: z.array(z.number().int()),
  authMessages: z.array(z.string().min(1)),
  pauseCloseCodes: z.array(z.number().int()),
})
export type ZaloErrorRules = z.infer<typeof ZaloErrorRules>

export const ZALO_ERROR_RULES: ZaloErrorRules = ZaloErrorRules.parse(errorsJson)

const HTTP_STATUS = /^Request failed with status code (\d{3})$/

function codeOf(e: unknown): number | null {
  if (e && typeof e === 'object' && 'code' in e && typeof e.code === 'number') return e.code
  return null
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : ''
}

export function classifyZaloError(
  e: unknown,
  rules: ZaloErrorRules = ZALO_ERROR_RULES,
): TransportError {
  if (e instanceof TransportError) return e
  const code = codeOf(e)
  const message = messageOf(e)
  const kind = (k: TransportErrorKind, providerCode: string) =>
    new TransportError(k, providerCode, `zalo_${k}`)
  if (code !== null) {
    if (rules.notFound.includes(code)) return kind('not_found', `zalo:${code}`)
    if (rules.blocked.includes(code)) return kind('blocked', `zalo:${code}`)
    if (rules.rateLimited.includes(code)) return kind('rate_limited', `zalo:${code}`)
    if (rules.authExpired.includes(code)) return kind('auth_expired', `zalo:${code}`)
    return kind('transient', `zalo:${code}`)
  }
  const http = HTTP_STATUS.exec(message)
  if (http) {
    const status = Number(http[1])
    if (rules.httpRateLimited.includes(status)) return kind('rate_limited', `http:${status}`)
    if (rules.httpAuthExpired.includes(status)) return kind('auth_expired', `http:${status}`)
    return kind('transient', `http:${status}`)
  }
  const lower = message.toLowerCase()
  if (rules.authMessages.some((m) => lower.includes(m))) return kind('auth_expired', 'session')
  return kind('transient', e instanceof Error ? e.name : 'unknown')
}

/** A closed listener with one of these codes means another session took the account. */
export function closeNeedsPause(code: number, rules: ZaloErrorRules = ZALO_ERROR_RULES) {
  return rules.pauseCloseCodes.includes(code)
}
