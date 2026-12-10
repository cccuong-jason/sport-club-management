/** API routes, uploaded files, robots.txt and the sitemaps (ADR 0043) are not localized. */
const UNLOCALIZED_PREFIXES = ['/api/', '/files/', '/sitemaps/']
const UNLOCALIZED_PATHS = ['/robots.txt', '/sitemap.xml']

export const isUnlocalizedPath = (path: string) =>
  UNLOCALIZED_PATHS.includes(path) || UNLOCALIZED_PREFIXES.some((p) => path.startsWith(p))
