import { isCrawlError } from '../errors'
import { jsonLd } from '../html'
import { parseAddress } from '../normalize/address'
import type { DiscoverContext, DiscoverResult, FetchRef } from '../sources/types'
import { asInt } from './common'
import { hasNextPage } from './thegioithethao'
import type { SiteContext } from './types'

/*
 * Sites whose listings are plain pages with a schema.org ItemList: one list per place or per
 * sport, `?page=N` for the next one.
 */

export type ListItem = { url: string; name: string | null; address: string | null }
type Cursor = { list: number; page: number }

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Venue pages an ItemList names, each once; `detail` is the path of a venue page. */
export function listItems(html: string, detail: RegExp): ListItem[] {
  const out = new Map<string, ListItem>()
  for (const list of jsonLd(html)) {
    if (list['@type'] !== 'ItemList' || !Array.isArray(list.itemListElement)) continue
    for (const i of list.itemListElement as Record<string, unknown>[]) {
      const url = str(i.url)
      if (!url || !URL.canParse(url) || !detail.test(new URL(url).pathname)) continue
      const item = (i.item ?? {}) as { address?: { streetAddress?: unknown } }
      out.set(url, { url, name: str(i.name), address: str(item.address?.streetAddress) })
    }
  }
  return [...out.values()]
}

/** Province slugs of a site ("ba-ria-vung-tau") that lie in the area's present province. */
export function provinceSlugs(slugs: unknown, areaId: string): string[] {
  if (!Array.isArray(slugs)) return []
  return slugs.filter(
    (s): s is string =>
      typeof s === 'string' && parseAddress(s.replace(/-/g, ' ')).provinceId === areaId,
  )
}

/**
 * Reads lists page by page and collects the venue pages they name. Resumable: the cursor is
 * saved after every page. A list the site does not have is an empty one.
 */
export async function walkLists(
  ctx: DiscoverContext,
  site: SiteContext,
  lists: readonly string[],
  detail: RegExp,
  keep: (i: ListItem) => string | null = () => null,
): Promise<DiscoverResult> {
  const maxPages = asInt(site.settings.maxListPages, 40)
  const start = (ctx.cursor ?? { list: 0, page: 1 }) as Cursor
  const refs: FetchRef[] = []
  const skipped: string[] = []
  for (let i = start.list; i < lists.length; i++) {
    for (let page = i === start.list ? start.page : 1; page <= maxPages; page++) {
      const url = `${site.baseUrl.replace(/\/$/, '')}${lists[i]}${page > 1 ? `?page=${page}` : ''}`
      let html: string
      try {
        html = (await site.get(ctx.http, url)).html
      } catch (e) {
        if (isCrawlError(e) && e.code === 'not_found') break
        throw e
      }
      const items = listItems(html, detail)
      const found: FetchRef[] = []
      for (const item of items) {
        const reason = keep(item)
        if (reason) skipped.push(reason)
        else found.push({ source: site.sourceId, ref: item.url, url: item.url })
      }
      refs.push(...found)
      const more = items.length > 0 && hasNextPage(html, page)
      await ctx.checkpoint?.(more ? { list: i, page: page + 1 } : { list: i + 1, page: 1 }, found)
      if (!more) break
    }
  }
  return { refs, documents: [], skipped }
}
