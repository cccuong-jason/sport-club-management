import { routing } from '@/i18n/locales'

/**
 * Where to go after signing up or in (`redirect_url`), as a path of this app; null for anything
 * else. An absolute address counts only on our own origin (Clerk writes those itself).
 */
export function returnPath(raw: string | string[] | undefined, origin: string): string | null {
  // Browsers read "\" as "/", so "/\evil.example" would leave the site.
  if (typeof raw !== 'string' || raw.includes('\\')) return null
  let url: URL
  try {
    url = new URL(raw, origin)
  } catch {
    return null
  }
  if (url.origin !== new URL(origin).origin) return null
  const locale = url.pathname.split('/')[1] ?? ''
  if (!(routing.locales as readonly string[]).includes(locale)) return null
  return url.pathname + url.search
}
