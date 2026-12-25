import type { HreflangAlternate, ProvinceId } from '@scm/contract'
import {
  absoluteUrl,
  SEO_LOCALES,
  sitemapPath,
  SITEMAP_INDEX_PATH,
  type SitemapFile,
} from './paths'

/*
 * Sitemaps and robots.txt (ADR 0043), rendered as text here so the web's route handlers only
 * wire a database call to a response. The protocol: at most 50,000 <url> per file and 50 MB;
 * each venue has one <url> per locale with xhtml:link alternates, so a file holds
 * floor(maxUrlsPerFile / locales) venues.
 */

export type SitemapUrl = {
  loc: string
  lastmod: Date | string
  alternates: readonly HreflangAlternate[]
}

export type SitemapIndexEntry = { loc: string; lastmod: Date | string | null }

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>'

export function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) =>
    c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c === "'" ? '&apos;' : '&quot;',
  )
}

const iso = (d: Date | string) => new Date(d).toISOString()

export function renderSitemapIndex(entries: readonly SitemapIndexEntry[]): string {
  const body = entries
    .map(
      (e) =>
        `<sitemap><loc>${escapeXml(e.loc)}</loc>${e.lastmod ? `<lastmod>${iso(e.lastmod)}</lastmod>` : ''}</sitemap>`,
    )
    .join('\n')
  return `${XML_HEAD}\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}${body ? '\n' : ''}</sitemapindex>\n`
}

export function renderUrlSet(urls: readonly SitemapUrl[]): string {
  const body = urls
    .map((u) => {
      const links = u.alternates
        .map(
          (a) =>
            `<xhtml:link rel="alternate" hreflang="${a.hreflang}" href="${escapeXml(a.href)}"/>`,
        )
        .join('')
      return `<url><loc>${escapeXml(u.loc)}</loc><lastmod>${iso(u.lastmod)}</lastmod>${links}</url>`
    })
    .join('\n')
  return `${XML_HEAD}\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${body}${body ? '\n' : ''}</urlset>\n`
}

/** Venues per sitemap file: every venue takes one <url> per locale. */
export const venuesPerFile = (maxUrlsPerFile: number, locales: number) =>
  Math.max(1, Math.floor(maxUrlsPerFile / locales))

export type ProvinceSitemapStat = {
  provinceId: ProvinceId | 'unknown'
  venues: number
  lastmod: Date | string | null
}

/** The files of the index: areas first, then each province's venue parts (none when empty). */
export function planSitemapFiles(
  stats: readonly ProvinceSitemapStat[],
  perFile: number,
): SitemapFile[] {
  const files: SitemapFile[] = [{ kind: 'areas' }]
  const sorted = [...stats].sort((a, b) => (a.provinceId < b.provinceId ? -1 : 1))
  for (const s of sorted) {
    const parts = Math.ceil(s.venues / perFile)
    for (let part = 1; part <= parts; part++) {
      files.push({ kind: 'venues', provinceId: s.provinceId, part })
    }
  }
  return files
}

export const sitemapIndexUrl = (siteUrl: string) => absoluteUrl(siteUrl, SITEMAP_INDEX_PATH)
export const sitemapFileUrl = (siteUrl: string, f: SitemapFile) =>
  absoluteUrl(siteUrl, sitemapPath(f))

/** Signed-in app sections (apps/web/src/app/[locale]/(main), onboarding, sign-in/up). */
export const PRIVATE_APP_SEGMENTS = [
  'attendance',
  'calendar',
  'dashboard',
  'events',
  'funds',
  'invite',
  'leaderboard',
  'match-payments',
  'notifications',
  'onboarding',
  'profile',
  'reports',
  'seasons',
  'settings',
  'sign-in',
  'sign-up',
  'team',
  'voting',
  'welcome',
] as const

/** Paths crawlers have no business in: the API, uploads and the signed-in app in each locale. */
export const ROBOTS_DISALLOW: readonly string[] = [
  '/api/',
  '/files/',
  ...SEO_LOCALES.flatMap((l) => PRIVATE_APP_SEGMENTS.map((s) => `/${l}/${s}`)),
]

export function renderRobotsTxt(
  siteUrl: string,
  o: { sitemap?: boolean; disallow?: readonly string[] } = {},
) {
  const disallow = o.disallow ?? ROBOTS_DISALLOW
  return [
    'User-agent: *',
    'Allow: /',
    ...disallow.map((p) => `Disallow: ${p}`),
    '',
    // Listed only once the pages are public (SEO_PAGES_PUBLIC on the web).
    ...(o.sitemap === false ? [] : [`Sitemap: ${sitemapIndexUrl(siteUrl)}`, '']),
  ].join('\n')
}
