import { renderRobotsTxt } from '@scm/core'
import { SEO_FILE_CACHE, seoPagesPublic, seoSiteUrl } from '@/lib/server/seo'

/** robots.txt (ADR 0043): private app areas disallowed; the sitemap once pages are public. */
export function GET() {
  return new Response(renderRobotsTxt(seoSiteUrl(), { sitemap: seoPagesPublic() }), {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': SEO_FILE_CACHE },
  })
}
