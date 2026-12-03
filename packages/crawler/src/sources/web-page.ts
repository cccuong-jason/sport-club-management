import { CrawlError } from '../errors'
import { detectPublishedAt, findPriceBoardImages } from '../html'
import type { Http } from '../http'
import { robotsChecker } from '../robots'
import type { RawDocument, SourceAdapter } from './types'

/*
 * Generic web pages (venue websites, seed URLs, websites found on Places).
 * robots.txt is respected unless the config turns it off; every request has a
 * timeout and a size cap (in Http). HTML is stored as fetched; price-board
 * images found on the page are fetched with it for the vision extractor.
 * Mapping to candidates is the extractor's job (map() returns null).
 */

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type WebPageOptions = {
  respectRobots: boolean
  /** Product token matched against robots.txt groups (the start of the User-Agent). */
  robotsAgent: string
  maxImagesPerPage: number
  maxImageBytes: number
}

export function webPageAdapter(opts: WebPageOptions): SourceAdapter {
  const checkers = new WeakMap<Http, (url: string) => Promise<void>>()
  const allowed = (http: Http, url: string) => {
    if (!opts.respectRobots) return Promise.resolve()
    let check = checkers.get(http)
    if (!check) {
      check = robotsChecker(http, opts.robotsAgent)
      checkers.set(http, check)
    }
    return check(url)
  }

  return {
    kind: 'web_page',
    granularity: 'area',
    availability: () => ({ enabled: true }),
    async discover({ area }) {
      return {
        refs: area.seeds.map((url) => ({ source: 'web_page' as const, ref: url, url })),
        documents: [],
      }
    },
    async fetch(ref, { http, now }) {
      const url = ref.url ?? ref.ref
      await allowed(http, url)
      const res = await http(url, { headers: { accept: 'text/html,text/plain;q=0.9' } })
      if (res.contentType !== 'text/html' && res.contentType !== 'text/plain') {
        throw new CrawlError('unsupported_content_type', false)
      }
      const text = res.text()
      const fetchedAt = now().toISOString()
      const related: RawDocument[] = []
      if (res.contentType === 'text/html' && opts.maxImagesPerPage > 0) {
        for (const img of findPriceBoardImages(text, res.url, opts.maxImagesPerPage)) {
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
              fetchedAt,
              publishedAt: null,
            })
          } catch (e) {
            // An image that fails does not fail the page; retryable errors still do.
            if (e instanceof CrawlError && e.retryable) throw e
          }
        }
      }
      return {
        source: 'web_page',
        sourceRef: url,
        url: res.url,
        kind: 'html',
        contentType: res.contentType,
        bytes: new TextEncoder().encode(text),
        httpStatus: res.status,
        fetchedAt,
        publishedAt: res.contentType === 'text/html' ? detectPublishedAt(text) : null,
        related,
      }
    },
    map: () => null,
  }
}
