import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getAreaOutline, listAreas, mapAreasVersion, unitsAt, type Database } from '@scm/core'
import {
  loadWards,
  type AreaOutlines,
  type OutlineShape,
  type SourceDefinition,
} from '@scm/crawler'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { beforeAll, expect, test } from 'vitest'
import { areaOutlinesHandler, extractDir } from '../src/areas'
import type { JobContext } from '../src/scheduler'

/* area_outlines_refresh (ADR 0067) on PGlite, with an extract that draws one unit. */

let db: Database
let dir: string
const ctx: JobContext = {
  now: () => new Date(),
  signal: new AbortController().signal,
  log: () => {},
}
const unit = loadWards().units.find((u) => u.code === '00070')!

const shape: OutlineShape = {
  polygons: [
    [
      [
        [105.84, 21.02],
        [105.86, 21.02],
        [105.86, 21.04],
        [105.84, 21.04],
        [105.84, 21.02],
      ],
    ],
  ],
  frame: { south: 21.02, west: 105.84, north: 21.04, east: 105.86 },
  around: [],
  neighbours: [],
  mark: { path: 'M0 0L100 0L100 100Z', width: 100, height: 100 },
}
/** What the crawler makes of an extract that draws one unit (its own tests read real PBF). */
const build = async (extract: { md5: string }): Promise<AreaOutlines> => ({
  md5: extract.md5,
  wards: new Map([[unit.code, shape]]),
  provinces: new Map([[unit.provinceId, shape]]),
  leftOut: {},
})

async function extract(md5: string) {
  await writeFile(join(dir, 'v.osm.pbf'), 'not parsed here')
  const now = new Date().toISOString()
  await writeFile(
    join(dir, 'extract.json'),
    JSON.stringify({
      file: 'v.osm.pbf',
      md5,
      bytes: 1,
      sourceUrl: 'https://example.test/v.osm.pbf',
      downloadedAt: now,
      checkedAt: now,
    }),
  )
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  dir = join(await mkdtemp(join(tmpdir(), 'scm-areas-')), 'osm_extract')
  await mkdir(dir)
}, 120_000)

test('the source keeps its files in a folder of its own', () => {
  const row = { id: 'geofabrik', adapter: 'osm_extract', enabled: true } as SourceDefinition
  expect(extractDir([row], '/cache')).toBe('/cache/geofabrik')
  expect(extractDir([{ ...row, enabled: false } as SourceDefinition], '/cache')).toBeNull()
  expect(extractDir([row], null)).toBeNull()
})

test('names first, outlines once there is an extract, and nothing twice', async () => {
  // Before the first download: every area by name, none with an outline.
  const run = areaOutlinesHandler({ db, extractDir: dir, build })
  expect(await run(ctx)).toMatchObject({ built: 1, areas: 34 + 3321, outlines: 0 })
  expect((await listAreas(db)).items).toHaveLength(34)
  expect((await getAreaOutline(db, unit.code)).polygons).toBeNull()
  expect(await run(ctx)).toEqual({ built: 0 })

  await extract('a'.repeat(32))
  expect(await run(ctx)).toMatchObject({ built: 1, areas: 34 + 3321, outlines: 2 })
  expect(await mapAreasVersion(db)).toBe(`osm-${'a'.repeat(32)}-f1`)
  expect((await getAreaOutline(db, unit.code)).polygons).toHaveLength(1)
  expect(await unitsAt(db, [{ lat: 21.03, lng: 105.85 }])).toEqual([unit.code])
  expect(await run(ctx)).toEqual({ built: 0 })

  // Another extract builds again; a lost cache keeps the outlines there are.
  await extract('b'.repeat(32))
  expect(await run(ctx)).toMatchObject({ built: 1 })
  expect(await areaOutlinesHandler({ db, extractDir: null })(ctx)).toEqual({ built: 0 })
  expect(await mapAreasVersion(db)).toBe(`osm-${'b'.repeat(32)}-f1`)
})
