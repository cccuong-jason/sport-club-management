import { createPrivateKey, createSign, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import type { ChannelResult, FetchLike } from './types'
import { classifyHttpStatus, networkFailure, retryAfterMs } from './types'

/*
 * Firebase Cloud Messaging, HTTP v1 (ADR 0082): one signed token request and one POST per
 * device, so no SDK. Nothing here logs: tokens and texts stay out of errors, too.
 */

export type FcmConfig = {
  /** The service account key file's JSON, as one string. */
  serviceAccountJson?: string
  fetch?: FetchLike
  now?: () => Date
}

export type FcmMessage = {
  token: string
  notification: { title: string; body: string }
  data: Record<string, string>
  android: {
    priority: 'HIGH' | 'NORMAL'
    ttl: string
    notification: { channel_id: string; tag: string }
  }
}

/** `gone`: this device will never get a message again; its row is deleted. */
export type FcmResult = ChannelResult | { ok: false; gone: true }

export type FcmClient = {
  readonly configured: boolean
  send(message: FcmMessage): Promise<FcmResult>
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const REQUEST_TIMEOUT_MS = 8_000
/** A cached access token is renewed this long before it ends. */
const RENEW_BEFORE_MS = 60_000

const ServiceAccount = z.object({
  project_id: z.string().regex(/^[a-z0-9:.-]+$/),
  client_email: z.string().min(3),
  private_key: z.string().min(1),
})

type Account = { projectId: string; clientEmail: string; key: KeyObject }

/** The account, or null when it is missing or unusable (the channel is then not configured). */
function parseAccount(json: string | undefined): Account | null {
  if (!json?.trim()) return null
  try {
    const a = ServiceAccount.parse(JSON.parse(json))
    return {
      projectId: a.project_id,
      clientEmail: a.client_email,
      key: createPrivateKey(a.private_key),
    }
  } catch {
    return null
  }
}

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

function signedAssertion(account: Account, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000)
  const body = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({
    iss: account.clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + 3600,
  })}`
  return `${body}.${createSign('RSA-SHA256').update(body).sign(account.key, 'base64url')}`
}

const TokenAnswer = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() })

const FcmErrorBody = z.object({
  error: z.object({
    message: z.string().default(''),
    details: z
      .array(
        z.object({
          errorCode: z.string().optional(),
          fieldViolations: z.array(z.object({ field: z.string().optional() })).optional(),
        }),
      )
      .default([]),
  }),
})

type Granted = { ok: true; token: string; until: number }
type Access = Granted | Extract<ChannelResult, { ok: false }>

/** What FCM's error means for the delivery and the device. */
export function classifyFcmError(
  status: number,
  body: string,
  retryAfter: number | null,
): FcmResult {
  let error: z.infer<typeof FcmErrorBody>['error'] = { message: '', details: [] }
  try {
    error = FcmErrorBody.parse(JSON.parse(body)).error
  } catch {
    // Not FCM's JSON (a proxy's page): the status decides.
  }
  if (error.details.some((d) => d.errorCode === 'UNREGISTERED')) return { ok: false, gone: true }
  // INVALID_ARGUMENT is also the answer to a mistake in our message: only a bad token is the device's.
  const badToken =
    error.details.some((d) => d.fieldViolations?.some((v) => v.field === 'message.token')) ||
    /registration token is not a valid/i.test(error.message)
  if (status === 400 && badToken) return { ok: false, gone: true }
  // Without UNREGISTERED, "not found" is the project, not the device.
  if (status === 404) return { ok: false, code: 'channel_not_configured' }
  return classifyHttpStatus(status, retryAfter)
}

export function fcmClient(cfg: FcmConfig): FcmClient {
  const account = parseAccount(cfg.serviceAccountJson)
  const clock = cfg.now ?? (() => new Date())
  const doFetch: FetchLike = cfg.fetch ?? ((url, init) => fetch(url, init as RequestInit))
  let access: Granted | null = null
  let pending: Promise<Access> | null = null

  async function requestAccess(a: Account): Promise<Access> {
    try {
      const res = await doFetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: signedAssertion(a, clock()),
        }).toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      const r = classifyHttpStatus(res.status, retryAfterMs(res.headers.get('retry-after')))
      if (r.ok) {
        const t = TokenAnswer.parse(JSON.parse(await res.text()))
        return { ok: true, token: t.access_token, until: clock().getTime() + t.expires_in * 1000 }
      }
      // 400 is `invalid_grant`: the key was revoked or is not one of Google's.
      return r.code === 'rejected' ? { ok: false, code: 'channel_not_configured' } : r
    } catch (e) {
      const r = networkFailure(e)
      return r.ok ? { ok: false, code: 'unknown' } : r
    }
  }

  /** One request for all who wait; a failure is not kept. */
  async function accessToken(a: Account): Promise<Access> {
    if (access && access.until - RENEW_BEFORE_MS > clock().getTime()) return access
    pending ??= requestAccess(a).finally(() => {
      pending = null
    })
    const next = await pending
    if (next.ok) access = next
    return next
  }

  async function post(a: Account, token: string, message: FcmMessage) {
    const res = await doFetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.projectId)}/messages:send`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    )
    return { res, body: await res.text() }
  }

  return {
    configured: account !== null,
    async send(message) {
      if (!account) return { ok: false, code: 'channel_not_configured' }
      try {
        let auth = await accessToken(account)
        if (!auth.ok) return auth
        let answer = await post(account, auth.token, message)
        if (answer.res.status === 401) {
          // The cached token may have been revoked before its time: once more with a new one.
          if (access?.token === auth.token) access = null
          auth = await accessToken(account)
          if (!auth.ok) return auth
          answer = await post(account, auth.token, message)
        }
        const { res, body } = answer
        if (res.status >= 200 && res.status < 300) {
          const id = z.object({ name: z.string() }).safeParse(safeJson(body))
          return { ok: true, providerMessageId: id.success ? id.data.name : null }
        }
        return classifyFcmError(res.status, body, retryAfterMs(res.headers.get('retry-after')))
      } catch (e) {
        return networkFailure(e)
      }
    },
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
