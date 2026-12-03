import type { SourceKind } from '@scm/contract'

/**
 * The "family" of a source reference: references in one family are not independent
 * witnesses. Every page of one website or directory is one family; a Facebook page or
 * TikTok account is one family; a player is one family whatever they report; anything
 * else (place ids, OSM ids, task ids) is its own family.
 */
export function sourceFamily(
  source: SourceKind,
  sourceRef: string,
  reporterUserId?: string | null,
): string {
  if (reporterUserId) return `${source}:user:${reporterUserId}`
  const ref = sourceRef.trim()
  if (/^https?:\/\//i.test(ref)) {
    try {
      const u = new URL(ref)
      const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|vi-vn)\./, '')
      if (source === 'facebook_page' || source === 'tiktok') {
        const first = u.pathname.split('/').filter(Boolean)[0] ?? ''
        return `${source}:${host}/${first.toLowerCase()}`
      }
      return `${source}:${host}`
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
 * Groups observations that are not independent of each other: same source family, or the
 * same evidence/text hash (directories copying each other). Transitive (union-find).
 * Returns groups of indices into the input, in first-seen order.
 */
export function groupIndependent(items: readonly Independent[]): number[][] {
  const parent = items.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!
      i = parent[i]!
    }
    return i
  }
  const firstByKey = new Map<string, number>()
  items.forEach((item, i) => {
    const keys = [`f:${sourceFamily(item.source, item.sourceRef, item.reporterUserId)}`]
    if (item.evidenceHash) keys.push(`h:${item.evidenceHash}`)
    for (const key of keys) {
      const seen = firstByKey.get(key)
      if (seen === undefined) firstByKey.set(key, i)
      else parent[find(i)] = find(seen)
    }
  })
  const groups = new Map<number, number[]>()
  items.forEach((_, i) => {
    const root = find(i)
    const g = groups.get(root)
    if (g) g.push(i)
    else groups.set(root, [i])
  })
  return [...groups.values()]
}
