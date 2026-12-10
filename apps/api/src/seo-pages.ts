import {
  AreaPage,
  AreaPageQuery,
  ProvincePageParams,
  seoPageRoutes,
  VenuePage,
  VenuePageQuery,
  VenuePageRedirect,
  VenueSlugParams,
  WardPageParams,
} from '@scm/contract'
import { getAreaPage, getVenuePage, type Database } from '@scm/core'
import type { Context, Hono } from 'hono'
import { sendCached } from './cache'
import { HttpProblem } from './problem'
import { enforce, fixedWindowLimiter, rateKey, sharedLimiter, type RateLimiter } from './rate-limit'

/*
 * Public SEO page payloads (ADR 0043). Shared caches may keep them for an hour and serve
 * them stale for a day while revalidating; a former slug or a merged venue answers 301 with
 * the canonical page in `Location` and in the body.
 */

export type SeoPageDeps = {
  db: Database | null
  /** Site origin for canonical and alternate URLs (NEXT_PUBLIC_APP_URL). */
  siteUrl: string
  now: () => Date
  limiter?: RateLimiter
}

/** Crawlers and page renders read these; per address, generous. */
export const SEO_PAGE_LIMIT = { limit: 120, windowMs: 60_000 } as const

export const PAGE_CACHE = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400'
export const REDIRECT_CACHE = 'public, max-age=3600, s-maxage=86400'

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

export function mountSeoPageRoutes(app: Hono, deps: SeoPageDeps) {
  const limiter =
    deps.limiter ??
    (deps.db
      ? sharedLimiter(deps.db, { scope: 'pages:anonymous', ...SEO_PAGE_LIMIT })
      : fixedWindowLimiter(SEO_PAGE_LIMIT))
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const limit = async (c: Context) =>
    enforce(c, await limiter.take(rateKey(c, null), deps.now().getTime()))

  const r = seoPageRoutes

  app.get(honoPath(r.getVenuePage.path), async (c) => {
    await limit(c)
    const { slug } = VenueSlugParams.parse(c.req.param())
    const { locale } = VenuePageQuery.parse(c.req.query())
    const result = await getVenuePage(db(), slug, {
      locale,
      siteUrl: deps.siteUrl,
      now: deps.now(),
    })
    if (result.kind === 'not_found') throw new HttpProblem('not_found')
    if (result.kind === 'redirect') {
      c.header('location', result.redirect.path)
      return sendCached(c, VenuePageRedirect, result.redirect, REDIRECT_CACHE, 301)
    }
    return sendCached(c, VenuePage, result.page, PAGE_CACHE)
  })

  const area = async (c: Context, wardSlug: string | null, provinceId: string) => {
    await limit(c)
    const q = AreaPageQuery.parse(c.req.query())
    const page = await getAreaPage(db(), {
      provinceId: ProvincePageParams.shape.province.parse(provinceId),
      wardSlug,
      page: q.page,
      locale: q.locale,
      siteUrl: deps.siteUrl,
      now: deps.now(),
    })
    if (!page) throw new HttpProblem('not_found')
    return sendCached(c, AreaPage, page, PAGE_CACHE)
  }

  app.get(honoPath(r.getProvincePage.path), async (c) => {
    const { province } = ProvincePageParams.parse(c.req.param())
    return area(c, null, province)
  })

  app.get(honoPath(r.getWardPage.path), async (c) => {
    const { province, ward } = WardPageParams.parse(c.req.param())
    return area(c, ward, province)
  })
}
