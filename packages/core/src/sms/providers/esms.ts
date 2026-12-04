import type {
  SmsDeliveryReport,
  SmsProvider,
  SmsReportInput,
  SmsSendFailure,
  SmsSendRequest,
  SmsSendResult,
} from '../provider'

/*
 * eSMS.vn brandname SMS (ADR 0030), customer-care type (SmsType 2), plain text (IsUnicode 0).
 * Public docs, read 2026-12-04:
 * - send: https://developers.esms.vn/en/esms-api/send-sms-api/send-otp-customer-care-message.md
 * - error codes: https://developers.esms.vn/esms-api/bang-ma-loi.md
 * - delivery reports: https://developers.esms.vn/esms-api/callback-url.md
 * Credentials travel in the JSON body (the provider's design); they are never logged.
 */

export const ESMS_SEND_ENDPOINT =
  'https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/'

export type EsmsConfig = {
  apiKey?: string
  secretKey?: string
  /** The registered brandname (sender id), at most 11 characters. */
  brandname?: string
  /** Sandbox: accepted and reported like a real send, never delivered or charged. */
  sandbox?: boolean
  /** Where eSMS sends delivery reports (our webhook URL including its token). */
  callbackUrl?: string
  endpoint?: string
  fetch?: typeof fetch
  timeoutMs?: number
}

/**
 * eSMS result codes and what we do with them. 100 is "accepted" (not yet delivered).
 * 124/199 mean eSMS already has this RequestId: an earlier attempt went through, so it is
 * a success without a new id. Unknown codes are `rejected` (never retried blindly).
 */
const CODES: Record<string, SmsSendFailure | 'duplicate'> = {
  '101': 'not_configured', // wrong ApiKey / SecretKey
  '102': 'not_configured', // account has no price table
  '103': 'insufficient_balance',
  '104': 'not_configured', // brandname does not exist (not registered)
  '108': 'invalid_number',
  '118': 'not_configured', // message type not enabled for the account
  '124': 'duplicate', // RequestId already used (24 h)
  '140': 'not_configured', // caller IP not whitelisted
  '143': 'not_configured', // account inactive or locked
  '146': 'template_not_registered', // CSKH content does not match a registered template
  '177': 'not_configured', // brandname not registered with this carrier
  '199': 'duplicate', // the same request is being processed
  '201': 'rejected', // blocked keywords
}

/** E.164 +84... to the national form eSMS documents (0xxxxxxxxx). */
export function esmsPhone(e164: string): string | null {
  return /^\+84\d{9,10}$/.test(e164) ? `0${e164.slice(3)}` : null
}

export function esmsProvider(cfg: EsmsConfig): SmsProvider {
  const configured = Boolean(cfg.apiKey && cfg.secretKey && cfg.brandname)
  const doFetch = cfg.fetch ?? fetch
  return {
    id: 'esms',
    configured,
    async send(req: SmsSendRequest): Promise<SmsSendResult> {
      if (!configured) return { ok: false, failure: 'not_configured', providerCode: null }
      const phone = esmsPhone(req.to)
      if (!phone) return { ok: false, failure: 'invalid_number', providerCode: null }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 15_000)
      try {
        const res = await doFetch(cfg.endpoint ?? ESMS_SEND_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({
            ApiKey: cfg.apiKey,
            SecretKey: cfg.secretKey,
            Phone: phone,
            Content: req.text,
            Brandname: cfg.brandname,
            SmsType: '2',
            IsUnicode: '0',
            Sandbox: cfg.sandbox ? '1' : '0',
            RequestId: req.requestId,
            ...(cfg.callbackUrl ? { CallbackUrl: cfg.callbackUrl } : {}),
          }),
          signal: controller.signal,
        })
        if (res.status === 429) {
          const after = Number(res.headers.get('retry-after'))
          return {
            ok: false,
            failure: 'rate_limited',
            providerCode: 'http_429',
            retryAfterMs: Number.isFinite(after) && after >= 0 ? after * 1000 : null,
          }
        }
        if (res.status >= 500) {
          return { ok: false, failure: 'unavailable', providerCode: `http_${res.status}` }
        }
        type Body = { CodeResult?: unknown; SMSID?: unknown }
        const body = (await res.json().catch(() => null)) as Body | null
        const code = body?.CodeResult === undefined ? null : String(body.CodeResult)
        if (res.status !== 200 || code === null) {
          return { ok: false, failure: 'rejected', providerCode: code ?? `http_${res.status}` }
        }
        if (code === '100') {
          const id = body?.SMSID
          return {
            ok: true,
            providerMessageId: typeof id === 'string' && id ? id : null,
          }
        }
        const mapped = CODES[code]
        if (mapped === 'duplicate') return { ok: true, providerMessageId: null }
        return { ok: false, failure: mapped ?? 'rejected', providerCode: code }
      } catch (e) {
        const name = e instanceof Error ? e.name : ''
        return {
          ok: false,
          failure: name === 'AbortError' || name === 'TimeoutError' ? 'timeout' : 'unavailable',
          providerCode: 'network',
        }
      } finally {
        clearTimeout(timer)
      }
    },
    /**
     * eSMS calls the CallbackUrl with GET and query params: SMSID, SendStatus (1 pending
     * approval, 2 waiting, 4 rejected, 5 done, 7 sent and awaiting report), SendSuccess and
     * SendFailed (counts; one recipient per message here).
     */
    parseReports(input: SmsReportInput): SmsDeliveryReport[] | null {
      const q = input.query
      const id = q.SMSID?.trim()
      const sendStatus = q.SendStatus?.trim()
      if (!id || id.length > 100 || !sendStatus || !/^\d{1,3}$/.test(sendStatus)) return null
      const success = Number(q.SendSuccess ?? '0')
      const failed = Number(q.SendFailed ?? '0')
      let status: SmsDeliveryReport['status'] = 'pending'
      if (sendStatus === '4') status = 'failed'
      else if (sendStatus === '5') {
        if (success > 0) status = 'delivered'
        else if (failed > 0) status = 'failed'
      }
      const providerStatus =
        sendStatus === '5'
          ? `5:${Number.isFinite(success) ? success : 0}/${Number.isFinite(failed) ? failed : 0}`
          : sendStatus
      return [{ providerMessageId: id, status, providerStatus }]
    },
  }
}
