import type { HreflangAlternate, ProvinceId, SeoLocale } from '@scm/contract'

/*
 * Public URLs of SEO pages (ADR 0043), in one place so the owner can rename the segments
 * before launch. Every locale has its prefix (next-intl `localePrefix: 'always'`); `vi` is the
 * default and the `x-default` alternate.
 */

export const SEO_LOCALES: readonly SeoLocale[] = ['vi', 'en']
export const X_DEFAULT_LOCALE: SeoLocale = 'vi'

export const SEO_SEGMENTS = { venue: 'venues', area: 'pitches', sitemaps: 'sitemaps' } as const

export const venuePath = (locale: SeoLocale, slug: string) =>
  `/${locale}/${SEO_SEGMENTS.venue}/${slug}`

export const areaPath = (locale: SeoLocale, provinceId: string, wardSlug?: string | null) =>
  `/${locale}/${SEO_SEGMENTS.area}/${provinceId}${wardSlug ? `/${wardSlug}` : ''}`

/** Page 1 has no query; later pages carry `?page=n` (each its own canonical). */
export const withPage = (path: string, page: number) => (page > 1 ? `${path}?page=${page}` : path)

/** An absolute URL from the site origin (no trailing slash needed) and a path. */
export function absoluteUrl(siteUrl: string, path: string): string {
  const origin = new URL(siteUrl).origin
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`
}

/** hreflang alternates for one page: every locale, plus x-default. */
export function alternatesFor(
  siteUrl: string,
  pathFor: (locale: SeoLocale) => string,
): HreflangAlternate[] {
  return [
    ...SEO_LOCALES.map((l) => ({ hreflang: l, href: absoluteUrl(siteUrl, pathFor(l)) })),
    { hreflang: 'x-default' as const, href: absoluteUrl(siteUrl, pathFor(X_DEFAULT_LOCALE)) },
  ]
}

/** Sitemap file names (under /sitemaps/). Province `unknown` holds venues with no province. */
export type SitemapFile =
  { kind: 'areas' } | { kind: 'venues'; provinceId: ProvinceId | 'unknown'; part: number }

export const SITEMAP_INDEX_PATH = '/sitemap.xml'

export function sitemapFileName(f: SitemapFile): string {
  return f.kind === 'areas' ? 'areas.xml' : `venues-${f.provinceId}-${f.part}.xml`
}

export const sitemapPath = (f: SitemapFile) => `/${SEO_SEGMENTS.sitemaps}/${sitemapFileName(f)}`

/** Reads a sitemap file name back; null for anything else (the route answers 404). */
export function parseSitemapFileName(
  name: string,
  isProvince: (id: string) => id is ProvinceId,
): SitemapFile | null {
  if (name === 'areas.xml') return { kind: 'areas' }
  const m = /^venues-([a-z0-9-]+)-([1-9]\d{0,4})\.xml$/.exec(name)
  if (!m) return null
  const id = m[1]!
  if (id !== 'unknown' && !isProvince(id)) return null
  return { kind: 'venues', provinceId: id as ProvinceId | 'unknown', part: Number(m[2]) }
}
