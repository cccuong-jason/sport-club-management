import { z } from 'zod'
import { venueSport, type VenueSport } from '@scm/contract'
import keywords from '../../config/keywords.vi.json'
import type { Area, WorkUnit } from '../area'
import { CrawlError } from '../errors'
import type { ApiMeter } from '../meter'
import { detectSports } from '../normalize'
import { canonicalUrl, hostOf, type SourceDefinition } from '../registry'
import { robotsGate } from '../sources/web-page'
import type { DiscoverContext, FetchRef, RawDocument, SourceAdapter } from '../sources/types'
import { fold } from '../text'
import { placeFor } from './queries'

/*
 * Exa (https://exa.ai) as a discovery and contents source (ADR 0058): a paid search API that
 * returns the text of the pages it finds. One unit is one locality. Its queries come from
 * config/keywords.vi.json (`exa`): every sport in the province's own unit (Vietnamese and
 * English), one Vietnamese query per sport in the smaller places. Templates come before
 * sports, so a run that stops at its cap has asked about every sport once.
 *
 * Every call is reserved with the ApiMeter first (requests per run, cost per day) and settled
 * to the cost Exa reports. A page's text goes through the frontier like any other page; the
 * site's robots.txt decides whether its text may be used at all. A dry run never calls: the
 * pipeline refuses it and the CLI prints plan() instead.
 */

const API = 'https://api.exa.ai/search'

/** Published price per request with up to 10 results, and per result beyond (USD * 1e6). */
export const EXA_PRICES = {
  auto: { request: 7_000, extraResult: 1_000 },
} as const

export const ExaSettings = z.object({
  /** Areas a CLI run covers when none is named (owner decision for the first runs, ADR 0058). */
  areas: z.array(z.string()).default([]),
  numResults: z.number().int().min(1).max(25).default(10),
  textMaxCharacters: z.number().int().min(500).max(30_000).default(12_000),
  sports: z
    .array(venueSport)
    .min(1)
    .default(keywords.exa.order as VenueSport[]),
})
export type ExaSettings = z.infer<typeof ExaSettings>

/** What the answer must hold; everything else in it is ignored. */
const ExaResponse = z.object({
  results: z.array(
    z.object({
      url: z.string(),
      title: z.string().nullish(),
      publishedDate: z.string().nullish(),
      text: z.string().nullish(),
      highlights: z.array(z.string()).nullish(),
    }),
  ),
  costDollars: z.object({ total: z.number().nonnegative() }).nullish(),
})

export type ExaQuery = { sport: VenueSport; language: 'vi' | 'en'; query: string }

/** The worst case of one request, reserved before it is sent. */
export const exaCostMicros = (numResults: number): number =>
  EXA_PRICES.auto.request + Math.max(0, numResults - 10) * EXA_PRICES.auto.extraResult

export function exaQueries(
  unit: WorkUnit | null,
  area: Area,
  province: Area | null,
  sports: readonly VenueSport[],
): ExaQuery[] {
  const place = placeFor(unit, area, province)
  const names = keywords.exa.names as Record<VenueSport, { vi: string; en: string }>
  const build = (template: string, language: 'vi' | 'en') =>
    sports.map((sport) => ({
      sport,
      language,
      query: template
        .replace('{sport}', () => names[sport][language])
        .replace('{place}', () => place),
    }))
  const { province: wide, locality } = keywords.exa.templates
  // A province's first unit is the province itself; a hand-made district is searched like one.
  const whole = area.kind === 'district' || unit?.kind !== 'locality' || unit.index === 0
  if (!whole) return locality.flatMap((t) => build(t, 'vi'))
  return [...wide.vi.flatMap((t) => build(t, 'vi')), ...wide.en.flatMap((t) => build(t, 'en'))]
}

export type ExaOptions = {
  apiKey: string | undefined
  /** Null: no meter, so no paid call is possible. */
  meter: ApiMeter | null
  respectRobots: boolean
  robotsAgent: string
  /** Hosts never read (blocked hosts) or read by their own parser: excluded from the search. */
  excludeHosts: readonly string[]
}

type Cursor = { query: number }

/** Letters only Vietnamese uses (horn, d-stroke, the U+1EA0 block), in either case. */
const VIETNAMESE = /[\u0110\u0111\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/

/** Shorter texts are a shell or a teaser: the live page is fetched instead. */
const MIN_TEXT = 200

/** Codes after which Exa did not run the search, so nothing is owed. */
const NOT_CHARGED = new Set([
  'budget_pages',
  'rate_limited',
  'upstream_denied',
  'upstream_rejected',
  'upstream_busy',
  'not_found',
])

export function exaAdapter(def: SourceDefinition, opts: ExaOptions): SourceAdapter {
  const settings = ExaSettings.parse(def.settings)
  const estimate = exaCostMicros(settings.numResults)
  const allowed = robotsGate(opts.respectRobots, opts.robotsAgent)
  const excludeDomains = [...new Set(opts.excludeHosts)].slice(0, 1200)
  const isExcluded = (host: string) =>
    excludeDomains.some((d) => host === d || host.endsWith(`.${d}`))
  const queriesOf = (ctx: Pick<DiscoverContext, 'area' | 'province' | 'unit'>) =>
    exaQueries(ctx.unit ?? null, ctx.area, ctx.province ?? null, settings.sports)

  async function search(ctx: DiscoverContext, query: string) {
    const { meter, apiKey } = opts
    if (!apiKey || !meter || !ctx.runId) throw new CrawlError('source_not_configured', false)
    const call = await meter.reserve(ctx.runId, estimate)
    if (!call.ok) throw new CrawlError(call.code, false)
    try {
      const res = await ctx.http(def.baseUrl ?? API, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({
          query,
          type: 'auto',
          numResults: settings.numResults,
          userLocation: 'VN',
          ...(excludeDomains.length ? { excludeDomains } : {}),
          contents: {
            text: { maxCharacters: settings.textMaxCharacters },
            highlights: true,
          },
        }),
        timeoutMs: 45_000,
      })
      const parsed = ExaResponse.safeParse(parseJson(res.text()))
      if (!parsed.success) throw new CrawlError('exa_invalid_response', false)
      const cost = parsed.data.costDollars?.total
      await call.settle(cost === undefined ? estimate : Math.ceil(cost * 1_000_000 - 1e-6))
      return parsed.data.results
    } catch (e) {
      // A timeout or a broken answer may have been billed: its estimate stays on the books.
      const free = e instanceof CrawlError && NOT_CHARGED.has(e.code)
      await call.settle(free ? 0 : estimate)
      throw e
    }
  }

  return {
    id: def.id,
    kind: def.candidateSource,
    granularity: 'locality',
    requestsPerUnit: settings.sports.length,
    defaultAreas: settings.areas,
    paid: true,
    availability() {
      if (!opts.apiKey || !opts.meter) return { enabled: false, code: 'source_not_configured' }
      return def.enabled ? { enabled: true } : { enabled: false, code: 'source_disabled' }
    },
    plan: (ctx) => queriesOf(ctx).map((q) => ({ query: q.query, costMicros: estimate })),
    async discover(ctx) {
      if (ctx.dryRun) throw new CrawlError('dry_run_plan_only', false)
      const queries = queriesOf(ctx)
      const place = [ctx.area.name, ctx.province?.name ?? ''].filter(Boolean).map(fold)
      const refs: FetchRef[] = []
      const skipped: string[] = []
      const seen = new Set<string>()
      for (let i = (ctx.cursor as Cursor | null)?.query ?? 0; i < queries.length; i++) {
        const results = await search(ctx, queries[i]!.query)
        const found: FetchRef[] = []
        const pages: RawDocument[] = []
        await Promise.all(
          results.map(async (r, rank) => {
            const url = canonicalUrl(r.url)
            if (!url) return void skipped.push('unsupported_url')
            if (seen.has(url)) return
            seen.add(url)
            const host = hostOf(url)
            if (isExcluded(host)) return void skipped.push('blocked_host')
            const text = (r.text ?? '').trim()
            const about = [r.title ?? '', ...(r.highlights ?? []), text.slice(0, 1_500), r.url]
            if (detectSports(about.join('\n')).length === 0) {
              return void skipped.push('irrelevant_result')
            }
            const folded = fold(`${r.title ?? ''}\n${text}`)
            const vietnamese =
              host.endsWith('.vn') ||
              VIETNAMESE.test(`${r.title ?? ''}\n${text}`) ||
              folded.includes('vietnam') ||
              place.some((p) => folded.includes(p))
            if (!vietnamese) return void skipped.push('outside_vietnam')
            const priority = Math.min(100, def.priority + Math.max(0, 20 - rank))
            const live = { source: 'web_page', ref: r.url, url: r.url, priority }
            if (text.length < MIN_TEXT) return void found.push(live)
            try {
              await allowed(ctx.http, r.url)
            } catch (e) {
              if (!(e instanceof CrawlError)) throw e
              // An unreadable robots.txt: the live fetch asks again later.
              if (e.retryable) found.push(live)
              else skipped.push(e.code)
              return
            }
            pages.push(resultDocument(def, r.url, r, text, ctx.now()))
          }),
        )
        refs.push(...found)
        if (!ctx.checkpoint) throw new CrawlError('checkpoint_required', false)
        await ctx.checkpoint({ query: i + 1 } satisfies Cursor, found, pages)
      }
      return { refs, documents: [], skipped }
    },
    fetch: () => Promise.reject(new CrawlError('source_not_implemented', false)),
    map: () => null,
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * A result as a stored page: title, then the text Exa returned. Nothing that depends on the
 * query (rank, highlights) goes in, so the same page found twice is the same bytes.
 */
function resultDocument(
  def: SourceDefinition,
  url: string,
  r: { title?: string | null; publishedDate?: string | null },
  text: string,
  at: Date,
): RawDocument {
  const published = r.publishedDate ? Date.parse(r.publishedDate) : NaN
  const title = (r.title ?? '').replace(/\s+/g, ' ').trim()
  return {
    source: def.candidateSource,
    sourceRef: url,
    url,
    kind: 'exa-result',
    contentType: 'text/plain',
    bytes: new TextEncoder().encode(`${title}\n\n${text}`),
    httpStatus: null,
    fetchedAt: at.toISOString(),
    // A date in the future is a parsing accident.
    publishedAt:
      Number.isFinite(published) && published <= at.getTime()
        ? new Date(published).toISOString()
        : null,
  }
}
