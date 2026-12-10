import { renderSitemapIndexXml, SITEMAP_TAG } from '@scm/core'
import { unstable_cache } from 'next/cache'
import { getDb } from '@/lib/server/db'
import { SEO_FILE_CACHE, seoPagesPublic, seoSiteUrl } from '@/lib/server/seo'

/*
 * Sitemap index (ADR 0043): areas.xml plus one file per province part. Cached under the
 * `sitemap` tag; the worker revalidates it when a page is added, changed or removed.
 */
const sitemapIndex = unstable_cache(
  async (siteUrl: string) => renderSitemapIndexXml(await getDb(), { siteUrl }),
  ['seo-sitemap-index'],
  { tags: [SITEMAP_TAG], revalidate: 86_400 },
)

export async function GET() {
  if (!seoPagesPublic()) return new Response('Not found', { status: 404 })
  return new Response(await sitemapIndex(seoSiteUrl()), {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': SEO_FILE_CACHE },
  })
}
