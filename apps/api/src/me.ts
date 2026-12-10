import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import { MeView, PhoneStatusView, meRoutes, phoneVerificationRoutes } from '@scm/contract'
import {
  confirmPhoneVerification,
  getOwnProfile,
  getPhoneStatus,
  PhoneVerificationError,
  phoneVerificationLimiters,
  startPhoneVerification,
  type ConfigReader,
  type Database,
  type PhoneVerificationConfig,
  type PhoneVerificationDeps,
} from '@scm/core'
import type { Authenticator, Caller } from './auth'
import { HttpProblem } from './problem'
import { rateKey } from './rate-limit'
import { reply } from './respond'

/*
 * The caller (ADR 0041): who they are (the first call signs them up) and their own phone
 * number, verified by a one-time SMS code. Codes are never logged or returned.
 */

export type MeDeps = {
  db: Database | null
  auth: Authenticator
  now: () => Date
  /** SMS sender, code secret, shared budgets and tunables. Without it: 503. */
  phone?: PhoneVerificationDeps
  /** The config store (ADR 0044): tunables and budgets read live unless `phone` fixes them. */
  config?: ConfigReader
}

const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown, status: 200 | 202 = 200) {
  return reply(c, schema, json<z.input<S>>(value), status)
}

export function mountMeRoutes(app: Hono, deps: MeDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }

  async function caller(c: Context): Promise<Caller> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return who
  }

  /** Fixed tunables (tests), else the store's current version, else the code's defaults. */
  async function phoneConfig(): Promise<PhoneVerificationConfig | undefined> {
    return deps.phone?.config ?? (await deps.config?.get('phone_verification'))
  }

  /** The phone deps of this request; shared budgets follow the live config. */
  async function phoneDeps(): Promise<PhoneVerificationDeps> {
    if (!deps.phone) throw new PhoneVerificationError('phone_verification_not_configured')
    const config = await phoneConfig()
    const limiters =
      deps.phone.limiters ?? (deps.db ? phoneVerificationLimiters(deps.db, config) : undefined)
    return { ...deps.phone, config, ...(limiters ? { limiters } : {}) }
  }

  async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
    return schema.parse(raw)
  }

  /** Waits become Retry-After; the error itself goes to onError (problem+json). */
  async function withRetryAfter<T>(c: Context, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      if (e instanceof PhoneVerificationError && e.retryAfterMs !== null) {
        c.header('retry-after', String(Math.max(1, Math.ceil(e.retryAfterMs / 1000))))
      }
      throw e
    }
  }

  app.get(meRoutes.getMe.path, async (c) => {
    const who = await caller(c)
    const [profile, phone] = await Promise.all([
      getOwnProfile(db(), who),
      getPhoneStatus(db(), who, await phoneConfig()),
    ])
    return send(c, MeView, {
      id: profile.id,
      name: profile.name,
      email: profile.email,
      phoneNumber: profile.phoneNumber,
      phoneVerified: phone.verified,
    })
  })

  const p = phoneVerificationRoutes
  app.get(p.getMyPhone.path, async (c) => {
    const who = await caller(c)
    return send(c, PhoneStatusView, await getPhoneStatus(db(), who, await phoneConfig()))
  })

  app.post(p.startPhoneVerification.path, async (c) => {
    const who = await caller(c)
    const input = await body(c, p.startPhoneVerification.body)
    const ip = rateKey(c, null).slice('ip:'.length)
    const status = await withRetryAfter(c, async () =>
      startPhoneVerification(db(), who, input, await phoneDeps(), {
        ip: ip === 'unknown' ? null : ip,
        now: deps.now(),
      }),
    )
    return send(c, PhoneStatusView, status, 202)
  })

  app.post(p.confirmPhoneVerification.path, async (c) => {
    const who = await caller(c)
    const input = await body(c, p.confirmPhoneVerification.body)
    const status = await withRetryAfter(c, async () =>
      confirmPhoneVerification(db(), who, input, await phoneDeps(), { now: deps.now() }),
    )
    return send(c, PhoneStatusView, status)
  })
}
