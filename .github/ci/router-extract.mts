// A tiny OSM extract for the router's smoke test (ADR 0067): one named road grid around the venue
// the crawl ingested, written where the worker keeps the real one. Run inside the worker image:
//   node --import tsx router-extract.mts <lat> <lng> <cache dir>
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  buildPbf,
  type TestNode,
  type TestWay,
} from '/repo/packages/crawler/test/osm-extract-helpers.ts'

const [lat, lng, dir] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]]
if (!Number.isFinite(lat) || !Number.isFinite(lng) || !dir) throw new Error('usage: lat lng dir')

const SIZE = 13
const STEP = 0.002
const id = (r: number, c: number) => 1 + r * SIZE + c
const nodes: TestNode[] = []
const ways: TestWay[] = []
for (let r = 0; r < SIZE; r++) {
  for (let c = 0; c < SIZE; c++) {
    nodes.push({ id: id(r, c), lat: lat + (r - 6) * STEP, lng: lng + (c - 6) * STEP })
  }
}
const line = [...Array(SIZE).keys()]
for (const k of line) {
  const tags = { highway: 'residential' }
  ways.push({ id: 1001 + k, refs: line.map((c) => id(k, c)), tags: { ...tags, name: `Row ${k}` } })
}
for (const k of line) {
  const tags = { highway: 'residential' }
  ways.push({
    id: 2001 + k,
    refs: line.map((r) => id(r, k)),
    tags: { ...tags, name: `Column ${k}` },
  })
}
const pbf = await buildPbf({ sorted: true, nodes, ways })
const md5 = createHash('md5').update(pbf).digest('hex')
const now = new Date().toISOString()
await mkdir(join(dir, 'osm_extract'), { recursive: true })
await writeFile(join(dir, 'osm_extract', 'ci.osm.pbf'), pbf)
await writeFile(
  join(dir, 'osm_extract', 'extract.json'),
  JSON.stringify({
    file: 'ci.osm.pbf',
    md5,
    bytes: pbf.length,
    sourceUrl: 'https://download.geofabrik.de/asia/vietnam-latest.osm.pbf',
    downloadedAt: now,
    checkedAt: now,
  }),
)
console.log(`extract of ${nodes.length} nodes and ${ways.length} ways`)
