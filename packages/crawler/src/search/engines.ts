import { CrawlError } from '../errors'
import { absoluteUrl, attrOf, findElement, findElements, innerText } from '../html'

/*
 * Result pages of keyless search engines, parsed into (url, title, snippet). No engine here
 * needs a key; none is ever asked to prove it is human: a challenge page ends the query with
 * `search_challenged` (not retried, never solved or worked around).
 */

export type SearchResult = { url: string; title: string; snippet: string; rank: number }

/** SearXNG's JSON API (`format=json` must be enabled on the instance). */
export function searxngUrl(base: string, query: string, page: number, language = 'vi-VN'): string {
  const u = new URL('search', base.endsWith('/') ? base : `${base}/`)
  u.searchParams.set('q', query)
  u.searchParams.set('format', 'json')
  u.searchParams.set('language', language)
  u.searchParams.set('safesearch', '0')
  if (page > 1) u.searchParams.set('pageno', String(page))
  return u.toString()
}

export function parseSearxng(body: string, offset = 0): SearchResult[] {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    throw new CrawlError('search_invalid_response', false)
  }
  const results = (json as { results?: unknown }).results
  if (!Array.isArray(results)) throw new CrawlError('search_invalid_response', false)
  return results
    .map((r) => r as Record<string, unknown>)
    .filter((r) => typeof r.url === 'string')
    .map((r, i) => ({
      url: r.url as string,
      title: typeof r.title === 'string' ? r.title : '',
      snippet: typeof r.content === 'string' ? r.content : '',
      rank: offset + i + 1,
    }))
}

/** html.duckduckgo.com result page for a query (region e.g. vn-vi). */
export function duckduckgoUrl(base: string, query: string, region: string): string {
  const u = new URL(base)
  u.searchParams.set('q', query)
  u.searchParams.set('kl', region)
  return u.toString()
}

/** DuckDuckGo wraps result links in a redirect: //duckduckgo.com/l/?uddg=<target>. */
function unwrapDuckduckgo(href: string): string | null {
  const abs = absoluteUrl(href, 'https://duckduckgo.com/')
  if (!abs) return null
  const u = new URL(abs)
  if (u.hostname.endsWith('duckduckgo.com') && u.pathname === '/l/') {
    return u.searchParams.get('uddg')
  }
  return abs
}

export function isDuckduckgoChallenge(status: number, html: string): boolean {
  return status === 202 || /anomaly(?:\.js)?\?|challenge-form|bots use duckduckgo/i.test(html)
}

export function parseDuckduckgo(html: string, status = 200): SearchResult[] {
  if (isDuckduckgoChallenge(status, html)) throw new CrawlError('search_challenged', false)
  const out: SearchResult[] = []
  for (const block of findElements(html, { cls: 'result' })) {
    if (/\bresult--ad\b/.test(attrOf(block, 'class') ?? '')) continue
    const link = findElement(block, { tag: 'a', cls: 'result__a' })
    const url = unwrapDuckduckgo(attrOf(link, 'href') ?? '')
    if (!url || !/^https?:\/\//.test(url)) continue
    out.push({
      url,
      title: innerText(link),
      snippet: innerText(findElement(block, { cls: 'result__snippet' })),
      rank: out.length + 1,
    })
  }
  return out
}
