import { CrawlError } from '../errors'
import type { SourceDefinition } from '../registry'
import { SITE_PARSERS } from '../sites'
import type { SiteContext } from '../sites/types'
import type { SourceAdapter } from './types'
import { fetchPage, robotsGate } from './web-page'

/*
 * A directory or booking site from the registry: a registry row with adapter `directory`,
 * its base URL, allowed paths, rate limit and robots policy, and `settings.parser` naming a
 * site parser (src/sites). The adapter does the polite fetching (robots.txt, conditional
 * requests, sanitising before storage); the parser lists venue pages and reads them.
 */

export type DirectoryOptions = { respectRobots: boolean; robotsAgent: string }

export function directoryAdapter(def: SourceDefinition, opts: DirectoryOptions): SourceAdapter {
  const parserId = typeof def.settings.parser === 'string' ? def.settings.parser : ''
  const parser = SITE_PARSERS[parserId]
  const allowed = robotsGate(opts.respectRobots && def.robotsPolicy === 'respect', opts.robotsAgent)
  const sanitize = parser?.sanitize ?? ((h: string) => h)
  const site: SiteContext = {
    sourceId: def.id,
    candidateSource: def.candidateSource,
    baseUrl: def.baseUrl!, // the registry schema requires it for directories
    settings: def.settings,
    async get(http, url) {
      await allowed(http, url)
      const res = await http(url, { headers: { accept: 'text/html' } })
      if (res.contentType !== 'text/html') throw new CrawlError('unsupported_content_type', false)
      const raw = res.text()
      return { html: sanitize(raw), url: res.url }
    },
  }

  return {
    id: def.id,
    kind: def.candidateSource,
    granularity: 'area',
    requestsPerUnit: parser?.requestsPerUnit ?? 1,
    availability: () =>
      !parser
        ? { enabled: false, code: 'parser_not_found' }
        : def.enabled
          ? { enabled: true }
          : { enabled: false, code: 'source_disabled' },
    async discover(ctx) {
      if (!parser) throw new CrawlError('parser_not_found', false)
      return parser.discover(ctx, site)
    },
    async fetch(ref, ctx) {
      const { text: _text, ...doc } = await fetchPage(ctx.http, ref.url ?? ref.ref, ctx, allowed, {
        source: def.candidateSource,
        sanitize,
      })
      return doc
    },
    map: (doc) => (parser ? parser.map(doc, site) : null),
  }
}
