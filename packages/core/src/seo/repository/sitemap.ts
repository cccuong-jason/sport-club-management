import { ProvinceId } from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { rowsOf, withVenueReader } from '../../venue-truth/repository/tx'
import { SEO_PAGE_RULES, type SeoPageRules } from '../domain/config'
import {
  absoluteUrl,
  alternatesFor,
  areaPath,
  SEO_LOCALES,
  venuePath,
  type SitemapFile,
} from '../domain/paths'
import {
  renderSitemapIndex,
  renderUrlSet,
  sitemapFileUrl,
  venuesPerFile,
  type SitemapIndexEntry,
  type SitemapUrl,
} from '../domain/sitemap'

/*
 * Sitemap data (ADR 0043), read as scm_app. Only indexable pages are listed; lastmod is the
 * page's content change time. Venue files are split by province (`unknown` for venues with
 * none) and then into parts of venuesPerFile, in venue id order so parts are stable.
 */

export type SitemapOptions = { siteUrl: string; rules?: SeoPageRules }

const isProvince = (id: string): id is ProvinceId => ProvinceId.safeParse(id).success

type PartRow = { province: string; part: number; venues: number; lastmod: Date | string | null }

/** Indexable venue counts and lastmod per (province, part). */
export async function sitemapParts(db: Database, rules: SeoPageRules = SEO_PAGE_RULES) {
  const per = venuesPerFile(rules.sitemap.maxUrlsPerFile, SEO_LOCALES.length)
  return withVenueReader(db, async (tx) => {
    const parts = rowsOf<PartRow>(
      await tx.execute(sql`
        select province, part, count(*)::int as venues, max(content_changed_at) as lastmod
        from (
          select coalesce(p.province_id, 'unknown') as province, p.content_changed_at,
            ((row_number() over (partition by p.province_id order by p.venue_id) - 1) / ${per})::int + 1 as part
          from venue_pages p join venues v on v.id = p.venue_id
          where p.indexable and v.merged_into_id is null and v.publishable
        ) x
        group by province, part
        order by province, part`),
    )
    const [areas] = rowsOf<{ count: number; lastmod: Date | string | null }>(
      await tx.execute(sql`
        select count(*)::int as count, max(content_changed_at) as lastmod
        from seo_areas where indexable`),
    )
    return {
      perFile: per,
      parts: parts.filter((p) => p.province === 'unknown' || isProvince(p.province)),
      areas: { count: Number(areas?.count ?? 0), lastmod: areas?.lastmod ?? null },
    }
  })
}

/** The sitemap index: the areas file, then each province's venue parts. */
export async function renderSitemapIndexXml(db: Database, o: SitemapOptions): Promise<string> {
  const { parts, areas } = await sitemapParts(db, o.rules)
  const entries: SitemapIndexEntry[] = [
    { loc: sitemapFileUrl(o.siteUrl, { kind: 'areas' }), lastmod: areas.lastmod },
    ...parts.map((p) => ({
      loc: sitemapFileUrl(o.siteUrl, {
        kind: 'venues',
        provinceId: p.province as ProvinceId | 'unknown',
        part: Number(p.part),
      }),
      lastmod: p.lastmod,
    })),
  ]
  return renderSitemapIndex(entries)
}

/** URLs of one sitemap file; null when the file does not exist (a part past the end). */
export async function sitemapUrls(
  db: Database,
  file: SitemapFile,
  o: SitemapOptions,
): Promise<SitemapUrl[] | null> {
  const rules = o.rules ?? SEO_PAGE_RULES
  const per = venuesPerFile(rules.sitemap.maxUrlsPerFile, SEO_LOCALES.length)
  return withVenueReader(db, async (tx) => {
    if (file.kind === 'areas') {
      const rows = rowsOf<{
        province_id: string
        ward_slug: string
        content_changed_at: Date | string
      }>(
        await tx.execute(sql`
          select province_id, ward_slug, content_changed_at from seo_areas
          where indexable order by province_id, ward_slug
          limit ${per}`),
      )
      return rows.flatMap((r) =>
        localized(o.siteUrl, r.content_changed_at, (l) =>
          areaPath(l, r.province_id, r.ward_slug || null),
        ),
      )
    }
    const province =
      file.provinceId === 'unknown'
        ? sql`p.province_id is null`
        : sql`p.province_id = ${file.provinceId}`
    const rows = rowsOf<{ slug: string; content_changed_at: Date | string }>(
      await tx.execute(sql`
        select v.slug, p.content_changed_at
        from venue_pages p join venues v on v.id = p.venue_id
        where p.indexable and v.merged_into_id is null and v.publishable and ${province}
        order by p.venue_id
        limit ${per} offset ${(file.part - 1) * per}`),
    )
    if (rows.length === 0 && file.part > 1) return null
    return rows.flatMap((r) =>
      localized(o.siteUrl, r.content_changed_at, (l) => venuePath(l, r.slug)),
    )
  })
}

/** One <url> per locale, each with every alternate (hreflang needs the full set on each). */
function localized(
  siteUrl: string,
  lastmod: Date | string,
  pathFor: (l: (typeof SEO_LOCALES)[number]) => string,
): SitemapUrl[] {
  const alternates = alternatesFor(siteUrl, pathFor)
  return SEO_LOCALES.map((l) => ({ loc: absoluteUrl(siteUrl, pathFor(l)), lastmod, alternates }))
}

export async function renderSitemapFileXml(
  db: Database,
  file: SitemapFile,
  o: SitemapOptions,
): Promise<string | null> {
  const urls = await sitemapUrls(db, file, o)
  return urls === null ? null : renderUrlSet(urls)
}
