import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import {
  ClaimDecisionInput,
  ClaimIdParams,
  ClaimReviewQuery,
  CreateInquiryInput,
  CreateReportInput,
  IdempotencyKey,
  InboundInquiryReply,
  InboundReplyResult,
  InquiryIdParams,
  InquiryList,
  InquiryListQuery,
  LogInquiryCallInput,
  OwnerEditInput,
  OwnerEditResult,
  RecordInquiryOutcomeInput,
  ReportDecisionInput,
  ReportIdParams,
  ReportReviewQuery,
  RequestClaimInput,
  RevokeClaimInput,
  VenueClaim,
  VenueClaimList,
  VenueClaimReview,
  VenueClaimReviewList,
  VenueInquiry,
  VenueInquiryDetail,
  VenueReport,
  VenueReportReview,
  VenueReportReviewList,
  VenueSlugParams,
  VerifyClaimInput,
  VerifyQueuePage,
  VerifyQueueQuery,
  venueVerificationRoutes as r,
} from '@scm/contract'
import {
  claimCodeHasher,
  createInquiry,
  createReport,
  decideClaim,
  decideReport,
  getInquiry,
  getVerifyQueuePage,
  ingestInquiryReply,
  listClaimReviews,
  listInquiries,
  listMyClaims,
  listReportReviews,
  logInquiryCall,
  recordInquiryOutcome,
  requestClaim,
  revokeClaim,
  sendInquiry,
  submitOwnerEdit,
  unconfiguredMessenger,
  unconfiguredOtpSender,
  verifyClaim,
  withdrawClaim,
  type ClaimCodeHasher,
  type Database,
  type OtpSender,
  type UserActor,
  type VenueMessenger,
} from '@scm/core'
import type { Authenticator } from './auth'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

export type VerificationDeps = {
  db: Database | null
  /** Signed-in users (reports and claims). */
  auth: Authenticator
  /** Operator and service tokens (/internal). */
  internalAuth?: InternalAuth
  /** Outbound inquiries (Zalo); without one, sending answers 503 `messenger_not_configured`. */
  messenger?: VenueMessenger
  /** Claim codes by SMS (ADR 0030); without a provider, claims answer 503 `messenger_not_configured`. */
  otp?: OtpSender
  /** HMAC key for claim codes (>= 32 chars); without one claims answer 503 `claims_not_configured`. */
  claimCodeSecret?: string
  now: () => Date
}

/** OpenAPI path template to Hono's: /v1/venues/{slug} -> /v1/venues/:slug */
const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

/** Dates become ISO strings, exactly as they will travel. */
const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown) {
  return reply(c, schema, json<z.input<S>>(value))
}

async function body(c: Context): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw new HttpProblem('bad_request', 'Body must be JSON')
  }
}

/** Remote venue verification (ADR 0028): operator console, provider webhook, player actions. */
export function mountVerificationRoutes(app: Hono, deps: VerificationDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const now = () => deps.now()
  const messenger = deps.messenger ?? unconfiguredMessenger
  const otp = deps.otp ?? unconfiguredOtpSender
  const internal: InternalAuth = deps.internalAuth ?? (() => null)
  const operator = (c: Context) => authorize(c, internal, 'operator')
  const service = (c: Context) => authorize(c, internal, 'service')

  let hasher: ClaimCodeHasher | null = null
  /** Built on first use, so a missing secret only affects claim routes (503). */
  const claimHasher = () => (hasher ??= claimCodeHasher(deps.claimCodeSecret))

  async function user(c: Context): Promise<UserActor> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return { kind: 'user', id: who.userId }
  }

  // --- operator: queue page and inquiries -------------------------------------

  app.get(honoPath(r.getVerifyQueuePage.path), async (c) => {
    const who = operator(c)
    const query = VerifyQueueQuery.parse(c.req.query())
    return send(c, VerifyQueuePage, await getVerifyQueuePage(db(), who, query))
  })

  app.get(honoPath(r.listVenueInquiries.path), async (c) => {
    const who = operator(c)
    const query = InquiryListQuery.parse(c.req.query())
    return send(c, InquiryList, { items: await listInquiries(db(), who, query) })
  })

  app.post(honoPath(r.createVenueInquiry.path), async (c) => {
    const who = operator(c)
    const input = CreateInquiryInput.parse(await body(c))
    return send(c, VenueInquiry, await createInquiry(db(), who, input, { messenger, now: now() }))
  })

  // Static segments before {inquiryId}: Hono matches in registration order.
  app.post(honoPath(r.logVenueInquiryCall.path), async (c) => {
    const who = operator(c)
    const input = LogInquiryCallInput.parse(await body(c))
    return send(c, VenueInquiry, await logInquiryCall(db(), who, input, { now: now() }))
  })

  app.post(honoPath(r.ingestVenueInquiryReply.path), async (c) => {
    const who = service(c)
    const input = InboundInquiryReply.parse(await body(c))
    return send(c, InboundReplyResult, await ingestInquiryReply(db(), who, input, { now: now() }))
  })

  app.get(honoPath(r.getVenueInquiry.path), async (c) => {
    const who = operator(c)
    const { inquiryId } = InquiryIdParams.parse(c.req.param())
    return send(c, VenueInquiryDetail, await getInquiry(db(), who, inquiryId))
  })

  app.post(honoPath(r.sendVenueInquiry.path), async (c) => {
    const who = operator(c)
    const { inquiryId } = InquiryIdParams.parse(c.req.param())
    return send(c, VenueInquiry, await sendInquiry(db(), who, inquiryId, { messenger, now: now() }))
  })

  app.post(honoPath(r.recordVenueInquiryOutcome.path), async (c) => {
    const who = operator(c)
    const { inquiryId } = InquiryIdParams.parse(c.req.param())
    const input = RecordInquiryOutcomeInput.parse(await body(c))
    const result = await recordInquiryOutcome(db(), who, inquiryId, input, { now: now() })
    return send(c, VenueInquiry, result)
  })

  // --- operator: claims and reports -------------------------------------------

  app.get(honoPath(r.listVenueClaimReviews.path), async (c) => {
    const who = operator(c)
    const query = ClaimReviewQuery.parse(c.req.query())
    return send(c, VenueClaimReviewList, { items: await listClaimReviews(db(), who, query) })
  })

  app.post(honoPath(r.decideVenueClaim.path), async (c) => {
    const who = operator(c)
    const { claimId } = ClaimIdParams.parse(c.req.param())
    const input = ClaimDecisionInput.parse(await body(c))
    return send(c, VenueClaimReview, await decideClaim(db(), who, claimId, input, { now: now() }))
  })

  app.post(honoPath(r.revokeVenueClaim.path), async (c) => {
    const who = operator(c)
    const { claimId } = ClaimIdParams.parse(c.req.param())
    const { reason } = RevokeClaimInput.parse(await body(c))
    return send(c, VenueClaimReview, await revokeClaim(db(), who, claimId, reason, { now: now() }))
  })

  app.get(honoPath(r.listVenueReportReviews.path), async (c) => {
    const who = operator(c)
    const query = ReportReviewQuery.parse(c.req.query())
    return send(c, VenueReportReviewList, { items: await listReportReviews(db(), who, query) })
  })

  app.post(honoPath(r.decideVenueReport.path), async (c) => {
    const who = operator(c)
    const { reportId } = ReportIdParams.parse(c.req.param())
    const input = ReportDecisionInput.parse(await body(c))
    return send(
      c,
      VenueReportReview,
      await decideReport(db(), who, reportId, input, { now: now() }),
    )
  })

  // --- signed-in users ----------------------------------------------------------

  app.post(honoPath(r.createVenueReport.path), async (c) => {
    const who = await user(c)
    const { slug } = VenueSlugParams.parse(c.req.param())
    const header = c.req.header('idempotency-key')
    const idempotencyKey = header === undefined ? null : IdempotencyKey.parse(header)
    const input = CreateReportInput.parse(await body(c))
    const report = await createReport(db(), who, slug, input, { now: now(), idempotencyKey })
    return send(c, VenueReport, report)
  })

  app.post(honoPath(r.requestVenueClaim.path), async (c) => {
    const who = await user(c)
    const { slug } = VenueSlugParams.parse(c.req.param())
    const input = RequestClaimInput.parse(await body(c))
    const claim = await requestClaim(db(), who, slug, input, {
      otp,
      hasher: claimHasher(),
      now: now(),
    })
    return send(c, VenueClaim, claim)
  })

  app.get(honoPath(r.listMyVenueClaims.path), async (c) => {
    const who = await user(c)
    return send(c, VenueClaimList, { items: await listMyClaims(db(), who) })
  })

  app.post(honoPath(r.verifyVenueClaim.path), async (c) => {
    const who = await user(c)
    const { claimId } = ClaimIdParams.parse(c.req.param())
    const { code } = VerifyClaimInput.parse(await body(c))
    const claim = await verifyClaim(db(), who, claimId, code, { hasher: claimHasher(), now: now() })
    return send(c, VenueClaim, claim)
  })

  app.post(honoPath(r.withdrawVenueClaim.path), async (c) => {
    const who = await user(c)
    const { claimId } = ClaimIdParams.parse(c.req.param())
    return send(c, VenueClaim, await withdrawClaim(db(), who, claimId, { now: now() }))
  })

  app.post(honoPath(r.submitOwnerEdit.path), async (c) => {
    const who = await user(c)
    const { claimId } = ClaimIdParams.parse(c.req.param())
    const input = OwnerEditInput.parse(await body(c))
    return send(
      c,
      OwnerEditResult,
      await submitOwnerEdit(db(), who, claimId, input, { now: now() }),
    )
  })
}
