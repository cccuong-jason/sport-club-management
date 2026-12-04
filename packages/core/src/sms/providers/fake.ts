import { SmsReportStatus } from '@scm/contract'
import type {
  SmsDeliveryReport,
  SmsProvider,
  SmsReportInput,
  SmsSendRequest,
  SmsSendResult,
} from '../provider'

type Scripted = SmsSendResult | ((r: SmsSendRequest) => SmsSendResult | Promise<SmsSendResult>)

export type FakeSmsProvider = SmsProvider & {
  /** Every request handed to send(), in order (tests read claim codes from here). */
  readonly sent: SmsSendRequest[]
  /** Queue outcomes for the next sends (default: accepted). */
  respond(...outcomes: Scripted[]): FakeSmsProvider
}

/**
 * In-memory provider for tests and local runs. Accepted messages get ids `<prefix>-1`,
 * `<prefix>-2`, ... A delivery report is a GET with `?id=<provider id>&status=` and status
 * `delivered`, `failed` or `pending`.
 */
export function fakeSmsProvider(opts: { idPrefix?: string } = {}): FakeSmsProvider {
  const prefix = opts.idPrefix ?? 'fake-sms'
  const script: Scripted[] = []
  const sent: SmsSendRequest[] = []
  const p: FakeSmsProvider = {
    id: 'fake',
    configured: true,
    sent,
    respond(...outcomes) {
      script.push(...outcomes)
      return p
    },
    async send(request) {
      sent.push(request)
      const next = script.shift()
      if (!next) return { ok: true, providerMessageId: `${prefix}-${sent.length}` }
      return typeof next === 'function' ? next(request) : next
    },
    parseReports(input: SmsReportInput): SmsDeliveryReport[] | null {
      const status = SmsReportStatus.safeParse(input.query.status)
      const id = input.query.id
      if (!id || !status.success) return null
      return [{ providerMessageId: id, status: status.data, providerStatus: status.data }]
    },
  }
  return p
}
