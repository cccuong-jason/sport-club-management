import { Hono } from 'hono'
import { BRAND, HealthResponse, buildOpenApiDocument, routes } from '@scm/contract'
import {
  createConfigReader,
  noopVenueObservationSink,
  RouteError,
  type ConfigReader,
} from '@scm/core'
import { mountAreaRoutes, type AreaDeps } from './areas'
import { disabledAuthenticator } from './auth'
import { mountDiscoveryRoutes, type DiscoveryDeps } from './discovery'
import { mountInquiryAgentRoutes, type InquiryAgentDeps } from './inquiry-agent'
import { mountExternalGameRoutes } from './external-games'
import { mountGameRoutes } from './games'
import { mountMatchRoutes, type MatchDeps } from './matches'
import { mountMeRoutes, type MeDeps } from './me'
import { mountNotificationRoutes, type NotificationDeps } from './notifications'
import { mountOpsRoutes } from './ops'
import { mountOpsPortalRoutes, type OpsPortalDeps } from './ops-portal'
import { mountPlayerCardRoutes, type PlayerCardDeps } from './player-card'
import { HttpProblem, toProblem } from './problem'
import { mountResultDisputeRoutes, type ResultDisputeDeps } from './result-disputes'
import { mountPlayedWardsRoutes } from './played-wards'
import { mountScheduleRoutes } from './schedule'
import { mountSeoPageRoutes, type SeoPageDeps } from './seo-pages'
import { mountSettlementRoutes } from './settlement'
import { mountCrawlCoverageRoutes } from './crawl-coverage'
import { mountCrawlVerificationRoutes } from './crawl-verification'
import { mountSocialRoutes } from './social'
import { mountVenueResolutionRoutes } from './venue-resolution'
import { reply } from './respond'
import { reportError } from './observability'
import { mountVenueRoutes, type VenueDeps } from './venues'
import { mountVerificationRoutes, type VerificationDeps } from './venue-verification'

export const API_VERSION = '0.1.0'

/** What the app needs from the outside world. Tests pass fakes; index.ts the real ones. */
export type AppDeps = MatchDeps &
  Pick<VenueDeps, 'internalAuth'> &
  Pick<DiscoveryDeps, 'limiters'> &
  Pick<AreaDeps, 'router' | 'routeLimiter' | 'meetingLimiter'> &
  Pick<VerificationDeps, 'messenger' | 'otp' | 'claimCodeSecret'> &
  Pick<NotificationDeps, 'vapidPublicKey' | 'webPush' | 'fcm' | 'sms' | 'testPushLimiter'> &
  Pick<InquiryAgentDeps, 'killSwitch'> &
  Pick<MeDeps, 'phone'> &
  Pick<PlayerCardDeps, 'storage' | 'cardLimiters'> &
  Pick<ResultDisputeDeps, 'resultDisputeConfig'> & {
    /** Site origin for SEO page URLs (NEXT_PUBLIC_APP_URL); a placeholder without one. */
    siteUrl?: string
    seoPageLimiter?: SeoPageDeps['limiter']
    opsPortalLimiters?: OpsPortalDeps['limiters']
    /** The config store reader (ADR 0044), shared by the routes that read tunables live. */
    config?: ConfigReader
    snapshotBytes?: OpsPortalDeps['snapshotBytes']
  }

/** Without NEXT_PUBLIC_APP_URL the payloads still build, with this origin. */
export const DEFAULT_SITE_URL = 'http://localhost:3000'

export function createApp(deps: Partial<AppDeps> = {}) {
  const app = new Hono()
  const resolved: AppDeps = {
    db: deps.db ?? null,
    auth: deps.auth ?? disabledAuthenticator,
    venueSink: deps.venueSink ?? noopVenueObservationSink,
    now: deps.now ?? (() => new Date()),
    vapidPublicKey: deps.vapidPublicKey ?? null,
    requireVerifiedPhoneForDeposits: deps.requireVerifiedPhoneForDeposits,
  }

  app.get(routes.health.path, (c) =>
    reply(c, HealthResponse, {
      status: 'ok',
      version: API_VERSION,
      time: new Date().toISOString(),
    }),
  )

  app.get('/openapi.json', (c) =>
    c.json(buildOpenApiDocument({ title: `${BRAND.id} API`, version: API_VERSION })),
  )

  const config = deps.config ?? createConfigReader(resolved.db)
  mountVenueRoutes(app, {
    db: resolved.db ?? undefined,
    internalAuth: deps.internalAuth,
    now: resolved.now,
  })
  mountMatchRoutes(app, { ...resolved, config })
  mountSettlementRoutes(app, { ...resolved, internalAuth: deps.internalAuth })
  mountResultDisputeRoutes(app, {
    ...resolved,
    internalAuth: deps.internalAuth,
    resultDisputeConfig: deps.resultDisputeConfig,
    config,
  })
  mountMeRoutes(app, { ...resolved, phone: deps.phone, config })
  mountScheduleRoutes(app, resolved)
  mountPlayedWardsRoutes(app, resolved)
  mountPlayerCardRoutes(app, {
    ...resolved,
    internalAuth: deps.internalAuth,
    storage: deps.storage,
    cardLimiters: deps.cardLimiters,
    config,
  })
  mountDiscoveryRoutes(app, { ...resolved, limiters: deps.limiters })
  mountGameRoutes(app, { ...resolved, limiters: deps.limiters })
  mountExternalGameRoutes(app, { ...resolved, limiters: deps.limiters })
  mountAreaRoutes(app, {
    ...resolved,
    limiters: deps.limiters,
    routeLimiter: deps.routeLimiter,
    meetingLimiter: deps.meetingLimiter,
    router: deps.router,
  })
  mountVerificationRoutes(app, {
    ...resolved,
    internalAuth: deps.internalAuth,
    messenger: deps.messenger,
    otp: deps.otp,
    claimCodeSecret: deps.claimCodeSecret,
  })
  mountNotificationRoutes(app, {
    ...resolved,
    webPush: deps.webPush,
    fcm: deps.fcm,
    sms: deps.sms,
    testPushLimiter: deps.testPushLimiter,
  })
  mountOpsRoutes(app, { ...resolved, internalAuth: deps.internalAuth })
  mountInquiryAgentRoutes(app, {
    db: resolved.db,
    internalAuth: deps.internalAuth,
    killSwitch: deps.killSwitch,
    now: resolved.now,
  })

  mountSocialRoutes(app, { db: resolved.db, internalAuth: deps.internalAuth, now: resolved.now })
  mountCrawlCoverageRoutes(app, { db: resolved.db, internalAuth: deps.internalAuth })
  mountSeoPageRoutes(app, {
    db: resolved.db,
    siteUrl: deps.siteUrl ?? DEFAULT_SITE_URL,
    now: resolved.now,
    limiter: deps.seoPageLimiter,
  })
  mountCrawlVerificationRoutes(app, {
    db: resolved.db,
    internalAuth: deps.internalAuth,
    now: resolved.now,
    config,
  })
  mountVenueResolutionRoutes(app, {
    db: resolved.db,
    internalAuth: deps.internalAuth,
    now: resolved.now,
  })

  mountOpsPortalRoutes(app, {
    db: resolved.db,
    auth: resolved.auth,
    internalAuth: deps.internalAuth,
    now: resolved.now,
    limiters: deps.opsPortalLimiters,
    snapshotBytes: deps.snapshotBytes,
    config,
  })

  app.notFound(() => {
    throw new HttpProblem('not_found')
  })

  app.onError((err, c) => {
    const problem = toProblem(err, new URL(c.req.url).pathname)
    // A router that is off or slow is expected (ADR 0067); its health check tells the operator.
    if (problem.status >= 500 && !(err instanceof RouteError)) reportError(err)
    return c.body(JSON.stringify(problem), problem.status as 500, {
      'content-type': 'application/problem+json',
    })
  })

  return app
}

export type App = ReturnType<typeof createApp>
