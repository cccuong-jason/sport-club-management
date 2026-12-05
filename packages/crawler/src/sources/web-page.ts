import { CrawlError } from '../errors'
import { detectPublishedAt, findPriceBoardImages } from '../html'
import type { Http } from '../http'
import { robotsChecker } from '../robots'
import type { FetchContext, RawDocument, SourceAdapter } from './types'

/*
 * Generic web pages (venue websites, seed URLs, websites found on Places, pages found by
 * search). robots.txt is respected unless the config turns it off; every request has a
 * timeout and a size cap (in Http) and is conditional when the frontier holds validators
 * (a 304 ends the job as `not_modified`). HTML is stored as fetched; price-board images found
 * on the page are fetched with it for the vision extractor. Mapping to candidates is the
 * extractor's job (map() returns null).
 */

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type WebPageOptions = {
  respectRobots: boolean
  /** Product token matched against robots.txt groups (the start of the User-Agent). */
  robotsAgent: string
  maxImagesPerPage: number
  maxImageBytes: number
}

/** robots.txt checks per Http (one cache per job's request function). */
export function robotsGate(respect: boolean, agent: string) {
  const checkers = new WeakMap<Http, (url: string) => Promise<void>>()
  return (http: Http, url: string): Promise<void> => {
    if (!respect) return Promise.resolve()
    let check = checkers.get(http)
    if (!check) {
      check = robotsChecker(http, agent)
      checkers.set(http, check)
    }
    return check(url)
  }
}

/**
 * GETs one HTML or text page politely: robots.txt, a conditional request when validators are
 * known, `not_modified` on 304, and the response's validators kept for next time.
 */
export async function fetchPage(
  http: Http,
  url: string,
  ctx: FetchContext,
  allowed: (http: Http, url: string) => Promise<void>,
  opts: { source: RawDocument['source']; sanitize?: (html: string) => string } = {
    source: 'web_page',
  },
): Promise<RawDocument & { text: string }> {
  await allowed(http, url)
  const headers: Record<string, string> = { accept: 'text/html,text/plain;q=0.9' }
  if (ctx.conditional?.etag) headers['if-none-match'] = ctx.conditional.etag
  if (ctx.conditional?.lastModified) headers['if-modified-since'] = ctx.conditional.lastModified
  const res = await http(url, { headers })
  if (res.status === 304) throw new CrawlError('not_modified', false)
  if (res.contentType !== 'text/html' && res.contentType !== 'text/plain') {
    throw new CrawlError('unsupported_content_type', false)
  }
  const raw = res.text()
  const text = res.contentType === 'text/html' && opts.sanitize ? opts.sanitize(raw) : raw
  return {
    source: opts.source,
    sourceRef: url,
    url: res.url,
    kind: 'html',
    contentType: res.contentType,
    bytes: new TextEncoder().encode(text),
    httpStatus: res.status,
    fetchedAt: ctx.now().toISOString(),
    publishedAt: res.contentType === 'text/html' ? detectPublishedAt(text) : null,
    validators: { etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') },
    text,
  }
}

export function webPageAdapter(opts: WebPageOptions, id = 'web_page'): SourceAdapter {
  const allowed = robotsGate(opts.respectRobots, opts.robotsAgent)

  return {
    id,
    kind: 'web_page',
    granularity: 'area',
    availability: () => ({ enabled: true }),
    async discover({ area }) {
      return {
        refs: area.seeds.map((url) => ({ source: id, ref: url, url })),
        documents: [],
      }
    },
    async fetch(ref, ctx) {
      const { http } = ctx
      const url = ref.url ?? ref.ref
      const { text, ...page } = await fetchPage(http, url, ctx, allowed)
      const related: RawDocument[] = []
      if (page.contentType === 'text/html' && opts.maxImagesPerPage > 0) {
        for (const img of findPriceBoardImages(text, page.url ?? url, opts.maxImagesPerPage)) {
          try {
            await allowed(http, img)
            const r = await http(img, {
              maxBytes: opts.maxImageBytes,
              headers: { accept: 'image/*' },
            })
            if (!IMAGE_TYPES.has(r.contentType)) continue
            related.push({
              source: 'web_page',
              sourceRef: img,
              url: img,
              kind: 'image',
              contentType: r.contentType,
              bytes: r.bytes,
              httpStatus: r.status,
              fetchedAt: page.fetchedAt,
              publishedAt: null,
            })
          } catch (e) {
            // An image that fails does not fail the page; retryable errors still do.
            if (e instanceof CrawlError && e.retryable) throw e
          }
        }
      }
      return { ...page, related }
    },
    map: () => null,
  }
}
