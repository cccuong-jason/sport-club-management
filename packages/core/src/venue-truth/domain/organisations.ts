import { toE164 } from './normalize'

/*
 * Who runs a website (ADR 0048). Two sites one organisation runs are one witness: a turf seller
 * that publishes the same product page on two of its domains does not corroborate itself.
 * Every rule here can only join sites, never split a family, so a wrong link costs
 * corroboration and never invents it.
 *
 *   site        the registrable domain of a page host (`phui.bongdaplus.vn` -> `bongdaplus.vn`);
 *               sub-domains of one domain are one site. Multi-tenant platforms (blogspot.com,
 *               myharavan.com...) count as public suffixes, so each tenant is its own site.
 *   brand       sites with the same label under different suffixes (`foo.vn`, `foo.com.vn`).
 *   owner group sites an operator knows one owner runs (WHOIS, the sites' own about pages),
 *               from the corroboration config.
 *   site phone  a number one host prints for most of its venues (its own hotline); two hosts
 *               with a common site phone are one organisation. Computed over all venues by the
 *               nightly recompute (`siteLinksFromPhones`).
 *   mirror      within one venue: two generic web hosts serving the same path with the same
 *               number (`mirrorLinks`). Not for registry directories: they derive paths from
 *               venue names, so two independent directories can share a path and the
 *               venue's own number.
 *
 * Only web and directory families have a site; social targets, OSM objects, players and
 * operators have no organisation here.
 */

/** Second-level suffixes under which a label is the registrant's (Vietnam first). */
const PUBLIC_SUFFIXES = new Set([
  'com.vn',
  'net.vn',
  'org.vn',
  'edu.vn',
  'gov.vn',
  'info.vn',
  'biz.vn',
  'name.vn',
  'pro.vn',
  'health.vn',
  'ac.vn',
  'int.vn',
  'co.uk',
  'com.au',
  'co.jp',
  'com.sg',
])

/** Hosting platforms whose tenants are unrelated: the tenant label is the site. */
const PLATFORM_SUFFIXES = [
  'blogspot.com',
  'wordpress.com',
  'business.site',
  'wixsite.com',
  'weebly.com',
  'github.io',
  'web.app',
  'vercel.app',
  'netlify.app',
  'mysapo.net',
  'myharavan.com',
  'sites.google.com',
]

const URL_FAMILY = /^(web_page|directory_site):(.+)$/

/** The registrable domain of a host (lower case, without `www.`), or null for an IP or a bare label. */
export function registrableDomain(host: string): string | null {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^(www|m|mobile)\./, '')
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':')) return null
  const platform = PLATFORM_SUFFIXES.find((p) => h.endsWith(`.${p}`))
  const labels = h.split('.')
  if (platform) {
    const keep = platform.split('.').length + 1
    return labels.slice(-keep).join('.')
  }
  const two = labels.slice(-2).join('.')
  const keep = PUBLIC_SUFFIXES.has(two) && labels.length >= 3 ? 3 : 2
  return labels.slice(-keep).join('.')
}

const isPlatformSite = (site: string) => PLATFORM_SUFFIXES.some((p) => site.endsWith(`.${p}`))

/** The brand label of a site (`foo` for foo.com.vn), or null for a platform tenant. */
export function brandLabel(site: string): string | null {
  if (isPlatformSite(site)) return null
  return site.split('.')[0] || null
}

/** The site a source family belongs to: web and directory families only. */
export function siteOfFamily(family: string): string | null {
  const m = URL_FAMILY.exec(family)
  return m ? registrableDomain(m[2]!) : null
}

/** A link between two sites and why. */
export type SiteLink = {
  a: string
  b: string
  reason: 'owner_group' | 'site_phone' | 'mirror'
  /** The E.164 number behind a site_phone or mirror link. */
  phone?: string
}

export type OrganisationIndex = {
  /** The organisation of a source family; null when the family has no site. */
  orgOf(family: string): string | null
  /** This index with more links (one venue's mirrors); the original is unchanged. */
  with(links: readonly SiteLink[]): OrganisationIndex
}

class UnionFind {
  private parent = new Map<string, string>()
  find(x: string): string {
    let p = this.parent.get(x)
    if (p === undefined) {
      this.parent.set(x, x)
      return x
    }
    let root = x
    while (p !== root) {
      root = p!
      p = this.parent.get(root)!
    }
    let cur = x
    while (cur !== root) {
      const next = this.parent.get(cur)!
      this.parent.set(cur, root)
      cur = next
    }
    return root
  }
  union(a: string, b: string) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra === rb) return
    // The smaller key wins, so a component's key does not depend on the order of links.
    if (ra < rb) this.parent.set(rb, ra)
    else this.parent.set(ra, rb)
  }
}

function build(
  base: ((family: string) => string | null) | null,
  links: readonly SiteLink[],
  groups: readonly (readonly string[])[],
): OrganisationIndex {
  const uf = new UnionFind()
  const keyOfSite = (site: string) => {
    if (base) return base(`web_page:${site}`) ?? `org:${site}`
    const brand = brandLabel(site)
    if (brand) uf.union(`org:${site}`, `brand:${brand}`)
    return `org:${site}`
  }
  for (const g of groups) {
    const sites = g.map(registrableDomain).filter((s): s is string => s !== null)
    for (const s of sites.slice(1)) uf.union(keyOfSite(sites[0]!), keyOfSite(s))
  }
  for (const l of links) {
    const a = registrableDomain(l.a)
    const b = registrableDomain(l.b)
    if (a && b) uf.union(keyOfSite(a), keyOfSite(b))
  }
  const orgOf = (family: string) => {
    const site = siteOfFamily(family)
    if (!site) return null
    const root = uf.find(keyOfSite(site))
    return root
  }
  return { orgOf, with: (more) => build(orgOf, more, []) }
}

/**
 * The organisation index from operator owner groups and computed site links. Pure and
 * deterministic: the same groups and links give the same keys whatever their order.
 */
export function organisationIndex(
  opts: { groups?: readonly (readonly string[])[]; links?: readonly SiteLink[] } = {},
): OrganisationIndex {
  return build(null, opts.links ?? [], opts.groups ?? [])
}

type PhoneRow = { family: string; phone: string; venues: number }
type TotalRow = { family: string; venues: number }

/**
 * Hosts' own numbers: a number a site prints for at least `minVenues` venues and at least
 * `minShare` of all its venues (a directory listing a chain of three pitches never reaches
 * half of its venues). Two sites with a common site phone are one organisation.
 */
export function siteLinksFromPhones(
  rows: readonly PhoneRow[],
  totals: readonly TotalRow[],
  opts: { minVenues: number; minShare: number },
): SiteLink[] {
  const total = new Map<string, number>()
  for (const t of totals) {
    const site = siteOfFamily(t.family)
    if (site) total.set(site, (total.get(site) ?? 0) + t.venues)
  }
  const sitesByPhone = new Map<string, Set<string>>()
  const counts = new Map<string, number>()
  for (const r of rows) {
    const site = siteOfFamily(r.family)
    const phone = toE164(r.phone)
    if (!site || !phone) continue
    const k = `${site}\u0000${phone}`
    counts.set(k, (counts.get(k) ?? 0) + r.venues)
  }
  for (const [k, n] of counts) {
    const [site, phone] = k.split('\u0000') as [string, string]
    const all = total.get(site) ?? n
    if (n < opts.minVenues || n < opts.minShare * all) continue
    const s = sitesByPhone.get(phone) ?? new Set<string>()
    s.add(site)
    sitesByPhone.set(phone, s)
  }
  const out = new Map<string, SiteLink>()
  for (const [phone, sites] of [...sitesByPhone].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const sorted = [...sites].sort()
    for (const b of sorted.slice(1)) {
      const a = sorted[0]!
      if (!out.has(`${a}|${b}`)) out.set(`${a}|${b}`, { a, b, reason: 'site_phone', phone })
    }
  }
  return [...out.values()].sort((x, y) => (x.a + x.b < y.a + y.b ? -1 : 1))
}

type MirrorObservation = { source: string; sourceRef: string; field: string; value: unknown }

const pathOf = (ref: string): { site: string; path: string } | null => {
  let u: URL
  try {
    u = new URL(ref.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const site = registrableDomain(u.hostname)
  const path = u.pathname.toLowerCase().replace(/\/+$/, '')
  return site && path ? { site, path } : null
}

/**
 * Mirror pages within one venue: two generic web sites serving the same path (not the home
 * page) that print the same number. Copies of one page on sister domains.
 */
export function mirrorLinks(observations: readonly MirrorObservation[]): SiteLink[] {
  const byPath = new Map<string, Map<string, Set<string>>>()
  for (const o of observations) {
    if (o.source !== 'web_page') continue
    if ((o.field !== 'phone' && o.field !== 'zalo') || typeof o.value !== 'string') continue
    const p = pathOf(o.sourceRef)
    const phone = toE164(o.value)
    if (!p || !phone) continue
    const sites = byPath.get(p.path) ?? new Map<string, Set<string>>()
    const phones = sites.get(p.site) ?? new Set<string>()
    phones.add(phone)
    sites.set(p.site, phones)
    byPath.set(p.path, sites)
  }
  const out: SiteLink[] = []
  for (const sites of byPath.values()) {
    const list = [...sites.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a, pa] = list[i]!
        const [b, pb] = list[j]!
        if ([...pa].some((x) => pb.has(x))) out.push({ a, b, reason: 'mirror' })
      }
    }
  }
  return out
}
