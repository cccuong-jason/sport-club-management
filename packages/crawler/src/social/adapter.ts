import type { SocialPlatform } from '@scm/contract'
import { CrawlError } from '../errors'
import type { Extractor } from '../extract/types'
import type { BrowserRequest } from '../browser/fetcher'
import type { RawDocument, SourceAdapter } from '../sources/types'
import type { CrawlSourceKind } from '../store'
import {
  SOCIAL_DOC_KIND,
  SOCIAL_RAW_KIND,
  type ParsedSocialPage,
  type SocialDocument,
} from './document'
import { parseFacebook } from './facebook'
import { socialDocumentToCandidates } from './map'
import { targetViews, type SocialTarget } from './targets'
import { parseTiktok } from './tiktok'

/*
 * Facebook and TikTok as crawl sources (ADR 0033). `fetch` loads a page through the browser
 * `Http` it is given (the social runner passes the guarded browser fetcher), parses it, drops
 * personal data, runs the extractor on each item and returns the sanitised JSON snapshot with
 * the raw HTML as a related, short-lived document. `map` is deterministic on that snapshot.
 *
 * Built without a browser (the queue pipeline in every crawl worker), both report
 * `source_not_configured`: social pages are only loaded by the social tick.
 */

export type SocialAdapterOptions = {
  /** True only in the social runner, which passes the browser fetcher as ctx.http. */
  browser: boolean
  targets: readonly SocialTarget[]
  /** The rule extractor by default (post text stays on our machine). */
  extractor: Extractor
}

const SOURCE: Record<SocialPlatform, CrawlSourceKind> = {
  facebook: 'facebook_page',
  tiktok: 'tiktok',
}

export const socialSourceOf = (p: SocialPlatform) => SOURCE[p]

/** Fetch ref of one view of a target: `<targetId>:<view>`. */
export const viewRef = (targetId: string, view: string) => `${targetId}:${view}`

function socialAdapter(platform: SocialPlatform, opts: SocialAdapterOptions): SourceAdapter {
  const source = SOURCE[platform]
  const targets = new Map(opts.targets.filter((t) => t.platform === platform).map((t) => [t.id, t]))
  const parse = (html: string, t: SocialTarget, view: string): ParsedSocialPage =>
    platform === 'facebook' ? parseFacebook(html, t, view) : parseTiktok(html, t)

  return {
    kind: source,
    granularity: 'area',
    availability: () =>
      opts.browser ? { enabled: true } : { enabled: false, code: 'source_not_configured' },
    async discover({ area }) {
      const refs = [...targets.values()]
        .filter((t) => t.enabled && t.areaId === area.id)
        .flatMap((t) =>
          targetViews(t).map((v) => ({ source, ref: viewRef(t.id, v.view), url: v.url })),
        )
      return { refs, documents: [] }
    },
    async fetch(ref, { http, now }) {
      if (!opts.browser) throw new CrawlError('source_not_configured', false)
      const [id, view] = ref.ref.split(':') as [string, string | undefined]
      const target = targets.get(id)
      const v = target && targetViews(target).find((x) => x.view === view)
      if (!target || !v) throw new CrawlError('social_unknown_target', false)
      // The about tab is short; feeds and profiles get the configured scrolls.
      const req: BrowserRequest = v.view === 'about' ? { scrolls: 1 } : {}
      const res = await http(v.url, req)
      const html = res.text()
      const parsed = parse(html, target, v.view)
      if (!parsed.readable) throw new CrawlError('social_group_not_readable', false)
      const items: SocialDocument['items'] = []
      for (const item of parsed.items) {
        const r = await opts.extractor.extract({
          url: item.venueUrl,
          text: item.text,
          title: item.title,
          images: [],
        })
        items.push({ ...item, reading: r.page })
      }
      const fetchedAt = now().toISOString()
      const doc: SocialDocument = {
        v: 1,
        platform,
        targetId: target.id,
        targetKind: target.kind,
        view: v.view,
        url: v.url,
        pageName: parsed.pageName,
        extractor: opts.extractor.id,
        items,
        skipped: parsed.skipped,
      }
      const raw: RawDocument = {
        source,
        sourceRef: `${v.url}#raw`,
        url: res.url,
        kind: SOCIAL_RAW_KIND,
        contentType: 'text/html',
        bytes: new TextEncoder().encode(html),
        httpStatus: res.status,
        fetchedAt,
        publishedAt: null,
      }
      return {
        source,
        sourceRef: v.url,
        url: res.url,
        kind: SOCIAL_DOC_KIND,
        contentType: 'application/json',
        bytes: new TextEncoder().encode(JSON.stringify(doc)),
        httpStatus: res.status,
        fetchedAt,
        publishedAt: null,
        related: [raw],
      }
    },
    map(doc) {
      if (doc.meta.kind !== SOCIAL_DOC_KIND) {
        return { candidates: [], followUps: [], skipped: ['unsupported_document'] }
      }
      return socialDocumentToCandidates(doc)
    },
  }
}

export const facebookAdapter = (opts: SocialAdapterOptions) => socialAdapter('facebook', opts)
export const tiktokSourceAdapter = (opts: SocialAdapterOptions) => socialAdapter('tiktok', opts)
