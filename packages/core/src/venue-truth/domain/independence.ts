import type { SourceKind } from '@scm/contract'

/** Path segments on facebook.com that are not a Page or a group (no witness of their own). */
const FACEBOOK_NOT_A_TARGET = new Set([
  'events',
  'hashtag',
  'help',
  'l.php',
  'login',
  'login.php',
  'marketplace',
  'photo',
  'photo.php',
  'photos',
  'reel',
  'reels',
  'search',
  'share',
  'sharer',
  'sharer.php',
  'stories',
  'watch',
])

const FACEBOOK_HOSTS = new Set(['facebook.com', 'fb.com', 'fb.me', 'fb.watch'])
const TIKTOK_HOSTS = new Set(['tiktok.com', 'vt.tiktok.com', 'vm.tiktok.com'])

const SEGMENT = /^[a-z0-9][a-z0-9._-]{0,99}$/
const NUMERIC = /^\d{3,25}$/

const bareHost = (u: URL) => u.hostname.toLowerCase().replace(/^(www|m|mobile|vi-vn)\./, '')

/**
 * The social target a URL belongs to: a Facebook Page or group, or a TikTok account, as
 * `<platform>:<kind>:<id>`. Every post, photo or about page of one target is one witness, and
 * two targets are two witnesses, whichever source kind carried the URL. A Facebook or TikTok
 * URL that names no target (a share link, a search) is `<platform>:other`: the platform alone,
 * which never counts as more than one witness. Null for other hosts.
 */
export function socialTarget(ref: string): string | null {
  let u: URL
  try {
    u = new URL(ref.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = bareHost(u).replace(/^web\./, '')
  const parts = u.pathname
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p).toLowerCase()
      } catch {
        return p.toLowerCase()
      }
    })
  if (FACEBOOK_HOSTS.has(host)) {
    const [first, second, third] = parts
    const id = u.searchParams.get('id')
    if (first === 'groups' && second && SEGMENT.test(second)) return `facebook:group:${second}`
    if (
      (first === 'profile.php' || first === 'permalink.php' || first === 'story.php') &&
      id &&
      NUMERIC.test(id)
    ) {
      return `facebook:page:${id}`
    }
    if (first === 'people' && third && NUMERIC.test(third)) return `facebook:page:${third}`
    if ((first === 'pg' || first === 'p') && second && SEGMENT.test(second)) {
      // New-style /p/Name-100064123456789/: the trailing number is the Page id.
      const tail = /-(\d{10,25})$/.exec(second)
      return `facebook:page:${tail ? tail[1] : second}`
    }
    const structural = ['groups', 'people', 'pg', 'p'].includes(first ?? '')
    if (first && !structural && !FACEBOOK_NOT_A_TARGET.has(first) && !first.includes('.php')) {
      if (SEGMENT.test(first)) return `facebook:page:${first}`
    }
    return 'facebook:other'
  }
  if (TIKTOK_HOSTS.has(host)) {
    const handle = parts[0]?.startsWith('@') ? parts[0].slice(1) : null
    if (handle && /^[a-z0-9._]{2,24}$/.test(handle)) return `tiktok:profile:${handle}`
    return 'tiktok:other'
  }
  return null
}

/**
 * The "family" of a source reference: references in one family are not independent
 * witnesses. Every page of one website or directory is one family; each Facebook Page or
 * group and each TikTok account is its own family (socialTarget); a player is one family
 * whatever they report; Overture is one family; anything else (place ids, OSM ids, task ids)
 * is its own family.
 */
export function sourceFamily(
  source: SourceKind,
  sourceRef: string,
  reporterUserId?: string | null,
): string {
  if (reporterUserId) return `${source}:user:${reporterUserId}`
  // Overture is one origin, whoever a record comes from (Meta, Foursquare...; ADR 0073).
  if (source === 'overture') return 'overture'
  const ref = sourceRef.trim()
  if (/^https?:\/\//i.test(ref)) {
    const social = socialTarget(ref)
    if (social) return social
    try {
      return `${source}:${bareHost(new URL(ref))}`
    } catch {
      // fall through: not a parseable URL
    }
  }
  return `${source}:${ref}`
}

type Independent = {
  source: SourceKind
  sourceRef: string
  reporterUserId?: string | null
  evidenceHash?: string | null
}

/**
 * Groups observations that are not independent of each other: same source family, the same
 * evidence/text hash (directories copying each other), or the same organisation (`orgOf`:
 * sister sites of one owner, ADR 0048). An Overture record is mostly a Facebook page at second
 * hand, so it joins the first Facebook family next to it instead of being one more witness
 * (ADR 0073); it never ties two Facebook pages together. Transitive (union-find). Returns groups
 * of indices into the input, in first-seen order.
 */
export function groupIndependent(
  items: readonly Independent[],
  orgOf?: (family: string) => string | null,
): number[][] {
  const parent = items.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!
      i = parent[i]!
    }
    return i
  }
  const firstByKey = new Map<string, number>()
  let firstFacebook: number | undefined
  let firstOverture: number | undefined
  items.forEach((item, i) => {
    const family = sourceFamily(item.source, item.sourceRef, item.reporterUserId)
    if (family === 'overture') firstOverture ??= i
    else if (family.startsWith('facebook:')) firstFacebook ??= i
    const keys = [`f:${family}`]
    if (item.evidenceHash) keys.push(`h:${item.evidenceHash}`)
    const org = orgOf?.(family)
    if (org) keys.push(`o:${org}`)
    for (const key of keys) {
      const seen = firstByKey.get(key)
      if (seen === undefined) firstByKey.set(key, i)
      else parent[find(i)] = find(seen)
    }
  })
  if (firstOverture !== undefined && firstFacebook !== undefined) {
    parent[find(firstOverture)] = find(firstFacebook)
  }
  const groups = new Map<number, number[]>()
  items.forEach((_, i) => {
    const root = find(i)
    const g = groups.get(root)
    if (g) g.push(i)
    else groups.set(root, [i])
  })
  return [...groups.values()]
}
