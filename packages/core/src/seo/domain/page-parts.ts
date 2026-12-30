import type {
  AreaKind,
  GeneratedNameLabel,
  MessageRef,
  SourceAttribution,
  SourceKind,
} from '@scm/contract'
import { normalizeVenueName } from '../../venue-truth/domain/normalize'

/*
 * Small pure parts of page payloads (ADR 0043): source attribution, alternative names, and
 * the title/description message references. Messages live under `SeoPages` in the web
 * messages files; the web adds `brand` (Brand.name) and, where a province is involved,
 * `province` (rendered from SeoPages.provinces.<id>) to the params below.
 */

type Licence = {
  notice: string | null
  license: string | null
  licenseUrl: string | null
  /** List the web hosts of the references (directory and web pages only). */
  hosts: boolean
}

/** What each kind of source requires a page to print. OSM data is ODbL (ADR 0038). */
export const SOURCE_LICENCES: Record<SourceKind, Licence> = {
  osm: {
    notice: '© OpenStreetMap contributors',
    license: 'ODbL-1.0',
    licenseUrl: 'https://www.openstreetmap.org/copyright',
    hosts: false,
  },
  google_places: {
    notice: 'Google Maps',
    license: null,
    licenseUrl: 'https://cloud.google.com/maps-platform/terms',
    hosts: false,
  },
  web_page: { notice: null, license: null, licenseUrl: null, hosts: true },
  directory_site: { notice: null, license: null, licenseUrl: null, hosts: true },
  // Overture's Places come under CDLA-Permissive-2.0, Apache-2.0 and CC0-1.0 by record source; its
  // attribution page names them all (ADR 0073).
  overture: {
    notice: 'Overture Maps Foundation',
    license: 'CDLA-Permissive-2.0',
    licenseUrl: 'https://docs.overturemaps.org/attribution/',
    hosts: false,
  },
  facebook_page: { notice: null, license: null, licenseUrl: null, hosts: false },
  tiktok: { notice: null, license: null, licenseUrl: null, hosts: false },
  zalo_inquiry: { notice: null, license: null, licenseUrl: null, hosts: false },
  player_checkin: { notice: null, license: null, licenseUrl: null, hosts: false },
  owner: { notice: null, license: null, licenseUrl: null, hosts: false },
  operator: { notice: null, license: null, licenseUrl: null, hosts: false },
  operator_inquiry: { notice: null, license: null, licenseUrl: null, hosts: false },
  player_report: { notice: null, license: null, licenseUrl: null, hosts: false },
  // The LLM judge's assessments (ADR 0045) only re-read other sources' snapshots, whose own
  // entries carry the notices; never shown as a source of their own.
  llm_assessment: { notice: null, license: null, licenseUrl: null, hosts: false },
  // Geocoded pins come from Nominatim, i.e. OpenStreetMap data (ADR 0037): ODbL as well.
  geocoder: {
    notice: '\u00a9 OpenStreetMap contributors',
    license: 'ODbL-1.0',
    licenseUrl: 'https://www.openstreetmap.org/copyright',
    hosts: false,
  },
}

/** Host of an absolute http(s) reference, lower case without `www.`; null otherwise. */
export function hostOf(ref: string): string | null {
  if (!/^https?:\/\//i.test(ref)) return null
  try {
    return new URL(ref).hostname.toLowerCase().replace(/^www\./, '') || null
  } catch {
    return null
  }
}

const MAX_HOSTS = 5

/** Attribution per source kind, in a stable order (kind, then hosts by name). */
export function attributionOf(
  refs: readonly { source: SourceKind; sourceRef: string }[],
): SourceAttribution[] {
  const by = new Map<SourceKind, { count: number; hosts: Set<string> }>()
  for (const r of refs) {
    const e = by.get(r.source) ?? { count: 0, hosts: new Set<string>() }
    e.count++
    if (SOURCE_LICENCES[r.source].hosts) {
      const h = hostOf(r.sourceRef)
      if (h) e.hosts.add(h)
    }
    by.set(r.source, e)
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([source, e]) => {
      const l = SOURCE_LICENCES[source]
      return {
        source,
        count: e.count,
        labelKey: `SeoPages.sources.${source}`,
        notice: l.notice,
        license: l.license,
        licenseUrl: l.licenseUrl,
        hosts: [...e.hosts].sort().slice(0, MAX_HOSTS),
      }
    })
}

export const MAX_ALTERNATIVE_NAMES = 5

/**
 * Other names sources used for a venue: one spelling per normalized name (the most frequent,
 * ties: the smallest), the display name left out, most frequent first, at most five.
 */
export function alternativeNames(displayName: string, names: readonly unknown[]): string[] {
  const own = normalizeVenueName(displayName)
  const groups = new Map<string, Map<string, number>>()
  for (const raw of names) {
    if (typeof raw !== 'string') continue
    const name = raw.replace(/\s+/g, ' ').trim()
    if (!name || name.length > 200) continue
    const key = normalizeVenueName(name)
    if (!key || key === own) continue
    const g = groups.get(key) ?? new Map<string, number>()
    g.set(name, (g.get(name) ?? 0) + 1)
    groups.set(key, g)
  }
  const ranked = [...groups.values()].map((g) => {
    const [spelling] = [...g.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]!
    const total = [...g.values()].reduce((s, n) => s + n, 0)
    return { spelling, total }
  })
  return ranked
    .sort((a, b) => b.total - a.total || (a.spelling < b.spelling ? -1 : 1))
    .slice(0, MAX_ALTERNATIVE_NAMES)
    .map((r) => r.spelling)
}

type Naming = { name: string; nameLabel: GeneratedNameLabel | null }

/** Venue page title and description (ADR 0043). */
export function venueMessages(
  n: Naming,
  sources: number,
  /** False for a venue without football (ADR 0058): its page speaks of courts. */
  football = true,
): { title: MessageRef; description: MessageRef } {
  if (n.nameLabel) {
    const k = n.nameLabel.key
    const place = n.nameLabel.params.place
    return {
      title: { key: `SeoPages.venue.titleGenerated.${k}`, params: { place } },
      description: { key: `SeoPages.venue.descriptionGenerated.${k}`, params: { place, sources } },
    }
  }
  return {
    title: {
      key: football ? 'SeoPages.venue.title' : 'SeoPages.venue.titleCourts',
      params: { name: n.name },
    },
    description: {
      key: football ? 'SeoPages.venue.description' : 'SeoPages.venue.descriptionCourts',
      params: { name: n.name, sources },
    },
  }
}

/** Area page title and description; `page` > 1 is part of the title (each page its own). */
export function areaMessages(
  kind: AreaKind,
  ward: string | null,
  count: number,
  page: number,
): { title: MessageRef; description: MessageRef } {
  if (kind === 'ward') {
    const w = ward ?? ''
    return {
      title: { key: 'SeoPages.area.wardTitle', params: { ward: w, count, page } },
      description: { key: 'SeoPages.area.wardDescription', params: { ward: w, count } },
    }
  }
  return {
    title: { key: 'SeoPages.area.provinceTitle', params: { count, page } },
    description: { key: 'SeoPages.area.provinceDescription', params: { count } },
  }
}

/** Params the web adds to every SeoPages message (see the module comment). */
export const WEB_SUPPLIED_PARAMS = ['brand', 'province'] as const
