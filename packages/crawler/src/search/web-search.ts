import keywords from '../../config/keywords.vi.json'
import { CrawlError } from '../errors'
import type { SourceDefinition } from '../registry'
import { robotsGate } from '../sources/web-page'
import type { FetchRef, SourceAdapter } from '../sources/types'
import { detectSports } from '../normalize'
import { alternation, fold } from '../text'
import {
  duckduckgoUrl,
  parseDuckduckgo,
  parseSearxng,
  searxngUrl,
  type SearchResult,
} from './engines'
import { searchQueries } from './queries'

/*
 * Keyless discovery through search engines: a registry row with adapter `web_search`. One
 * unit is one locality; its queries come from the Vietnamese templates. Results whose title
 * and snippet name no sport are dropped (`irrelevant_result`); the rest become
 * refs for the frontier (the pipeline routes each URL to a directory parser or the generic
 * web source, and skips blocked hosts). Progress is checkpointed per query.
 */

const RELEVANT = new RegExp(`\\b(?:${alternation(keywords.webSearch.relevant)})\\b`)

export type WebSearchOptions = {
  respectRobots: boolean
  robotsAgent: string
  /** Environment for `settings.baseUrlEnv` (e.g. SEARXNG_URL). */
  env: Record<string, string | undefined>
}

type Cursor = { query: number }

export function webSearchAdapter(def: SourceDefinition, opts: WebSearchOptions): SourceAdapter {
  const engine = def.settings.engine
  const envName = typeof def.settings.baseUrlEnv === 'string' ? def.settings.baseUrlEnv : null
  const base = (envName ? opts.env[envName] : undefined) ?? def.baseUrl
  const pages = Math.min(3, Math.max(1, Number(def.settings.pagesPerQuery ?? 1) || 1))
  const region = typeof def.settings.region === 'string' ? def.settings.region : 'vn-vi'
  const maxResults = keywords.webSearch.maxResultsPerQuery
  const allowed = robotsGate(opts.respectRobots && def.robotsPolicy === 'respect', opts.robotsAgent)

  return {
    id: def.id,
    kind: def.candidateSource,
    granularity: 'locality',
    requestsPerUnit: keywords.webSearch.templates.length * pages,
    availability() {
      if (engine !== 'searxng' && engine !== 'duckduckgo_html') {
        return { enabled: false, code: 'engine_not_supported' }
      }
      if (!base) return { enabled: false, code: 'source_not_configured' }
      return def.enabled ? { enabled: true } : { enabled: false, code: 'source_disabled' }
    },
    async discover(ctx) {
      if (!base) throw new CrawlError('source_not_configured', false)
      const queries = searchQueries(ctx.unit ?? null, ctx.area, ctx.province ?? null)
      const start = (ctx.cursor as Cursor | null)?.query ?? 0
      const refs: FetchRef[] = []
      const skipped: string[] = []
      for (let q = start; q < queries.length; q++) {
        const found: FetchRef[] = []
        for (let page = 1; page <= pages; page++) {
          let results: SearchResult[]
          if (engine === 'searxng') {
            const url = searxngUrl(base, queries[q]!, page)
            const res = await ctx.http(url, { headers: { accept: 'application/json' } })
            results = parseSearxng(res.text(), (page - 1) * 20)
          } else {
            if (page > 1) break // the HTML endpoint pages by form POST; one page is enough
            const url = duckduckgoUrl(base, queries[q]!, region)
            await allowed(ctx.http, url)
            const res = await ctx.http(url, { headers: { accept: 'text/html' } })
            results = parseDuckduckgo(res.text(), res.status)
          }
          for (const r of results.slice(0, maxResults)) {
            const about = `${r.title} ${r.snippet} ${r.url}`
            if (!RELEVANT.test(fold(about)) && detectSports(about).length === 0) {
              skipped.push('irrelevant_result')
              continue
            }
            found.push({
              source: 'web_page',
              ref: r.url,
              url: r.url,
              priority: Math.min(100, def.priority + Math.max(0, 20 - r.rank)),
            })
          }
          if (results.length === 0) break
        }
        refs.push(...found)
        await ctx.checkpoint?.({ query: q + 1 } satisfies Cursor, found)
      }
      return { refs, documents: [], skipped }
    },
    fetch: () => Promise.reject(new CrawlError('source_not_implemented', false)),
    map: () => null,
  }
}
