import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExtractVenue } from '@scm/crawler'

/*
 * A CRAWL_CACHE_DIR holding an already downloaded and parsed OSM extract (manifest checked
 * just now, venues JSON for its md5), so the osm_extract source runs without the network.
 */

const MD5 = '0123456789abcdef0123456789abcdef'
const VERSION = '2026-12-07T21:21:35.000Z'
export { MD5 as EXTRACT_MD5, VERSION as EXTRACT_VERSION }

const venue = (
  ref: string,
  name: string | null,
  lat: number,
  lng: number,
  over: Partial<ExtractVenue> = {},
): ExtractVenue => ({
  ref,
  name,
  centre: null,
  members: [ref],
  pitchTypes: ['7'],
  geometry: {
    lat,
    lng,
    bbox: { south: lat - 0.0003, west: lng - 0.0003, north: lat + 0.0003, east: lng + 0.0003 },
    areaM2: 2_500,
  },
  tags: { leisure: 'pitch', sport: 'soccer', ...(name ? { name } : {}) },
  timestamp: '2024-05-01T00:00:00.000Z',
  disused: false,
  ...over,
})

/** Two venues in Hanoi (one unnamed, near a named road), one in Da Nang. */
export const EXTRACT_VENUES: ExtractVenue[] = [
  venue('way/101', 'Alpha Football Ground', 21.0285, 105.8542),
  // Unnamed: published with a label from the nearest named road (ADR 0040).
  venue('way/102', null, 21.0012, 105.8201, {
    anchors: {
      street: { kind: 'street', ref: 'way/900', name: 'Lotus Street', distanceM: 40 },
      landmark: null,
      locality: null,
    },
  }),
  venue('way/201', 'Beta Pitches', 16.0544, 108.2022, {
    centre: 'way/200',
    members: ['way/202', 'way/203'],
    pitchTypes: ['5'],
    tags: { leisure: 'sports_centre', name: 'Beta Pitches', 'addr:street': 'Bach Dang' },
  }),
]

export async function seedExtractCache(
  sourceId = 'osm_extract',
  venues: ExtractVenue[] = EXTRACT_VENUES,
  opts: { root?: string; md5?: string; version?: string } = {},
): Promise<string> {
  const root = opts.root ?? (await mkdtemp(join(tmpdir(), 'scm-extract-')))
  const EXTRACT_MD5 = opts.md5 ?? MD5
  const EXTRACT_VERSION = opts.version ?? VERSION
  const dir = join(root, sourceId)
  await mkdir(dir, { recursive: true })
  const now = new Date().toISOString()
  await writeFile(join(dir, 'vietnam-261207.osm.pbf'), 'not parsed: the venues JSON is used')
  await writeFile(
    join(dir, 'extract.json'),
    JSON.stringify({
      file: 'vietnam-261207.osm.pbf',
      md5: EXTRACT_MD5,
      bytes: 35,
      sourceUrl: 'https://download.geofabrik.de/asia/vietnam-261207.osm.pbf',
      downloadedAt: now,
      checkedAt: now,
    }),
  )
  await writeFile(
    join(dir, `venues-${EXTRACT_MD5}.json`),
    JSON.stringify({
      format: 'osm-extract-venues-v2',
      version: EXTRACT_VERSION,
      md5: EXTRACT_MD5,
      sourceUrl: 'https://download.geofabrik.de/asia/vietnam-261207.osm.pbf',
      bytes: 35,
      downloadedAt: now,
      downloaded: false,
      header: {
        replicationTimestamp: EXTRACT_VERSION,
        sequence: 4993,
        bbox: null,
        writingProgram: 'test',
      },
      parse: { passes: 3, nodes: 0, ways: 0, relations: 0, missingGeometry: 0 },
      cluster: {
        pitches: 4,
        centres: 1,
        footballCentres: 1,
        pitchesInCentres: 2,
        venues: 3,
        unnamedVenues: 1,
      },
      venues,
    }),
  )
  return root
}
