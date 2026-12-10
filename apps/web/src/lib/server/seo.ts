import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { RevalidateRequest, type RevalidateResponse } from '@scm/contract'

/*
 * Server helpers for the SEO route handlers (ADR 0043): the site origin, whether the pages
 * are public yet, and the on-demand revalidation endpoint the worker calls.
 */

/** Canonical origin of the site, without a trailing slash. */
export function seoSiteUrl(env: Record<string, string | undefined> = process.env): string {
  return (env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
}

/**
 * Sitemaps are served (and named in robots.txt) only once the venue and area pages exist:
 * listing URLs that answer 404 would teach search engines to ignore them.
 */
export const seoPagesPublic = (env: Record<string, string | undefined> = process.env) =>
  env.SEO_PAGES_PUBLIC === 'true'

export const MIN_REVALIDATE_SECRET_LENGTH = 32

/** Compares digests, so neither the length nor the content of the secret leaks by timing. */
function sameSecret(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

export type RevalidateDeps = {
  /** SEO_REVALIDATE_SECRET; unset or short turns the endpoint off (503). */
  secret: string | undefined
  revalidateTag: (tag: string) => void
  revalidatePath: (path: string) => void
}

const problem = (status: number, code: string) =>
  new Response(JSON.stringify({ type: 'about:blank', title: code, status, code }), {
    status,
    headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
  })

/**
 * POST /api/revalidate with `Authorization: Bearer <SEO_REVALIDATE_SECRET>` and
 * `{ tags, paths }`: drops those cache entries (on-demand ISR). The worker's seo_revalidate
 * job is the only caller.
 */
export async function handleRevalidate(req: Request, deps: RevalidateDeps): Promise<Response> {
  const secret = deps.secret?.trim()
  if (!secret || secret.length < MIN_REVALIDATE_SECRET_LENGTH)
    return problem(503, 'revalidate_not_configured')
  const auth = req.headers.get('authorization') ?? ''
  const given = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : ''
  if (!given || !sameSecret(given, secret)) return problem(401, 'unauthorized')
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return problem(400, 'validation_failed')
  }
  const parsed = RevalidateRequest.safeParse(body)
  if (!parsed.success) return problem(400, 'validation_failed')
  for (const tag of parsed.data.tags) deps.revalidateTag(tag)
  for (const path of parsed.data.paths) deps.revalidatePath(path)
  const out: RevalidateResponse = {
    revalidated: { tags: parsed.data.tags.length, paths: parsed.data.paths.length },
  }
  return new Response(JSON.stringify(out), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

/** XML and text responses of the sitemap routes: shared caches keep them for an hour. */
export const SEO_FILE_CACHE = 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400'
