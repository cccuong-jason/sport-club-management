import { join } from 'node:path'
import { PROVINCE_CODES, ProvinceId, type AreaBox } from '@scm/contract'
import { mapAreasVersion, replaceMapAreas, type MapAreaInput, type Database } from '@scm/core'
import {
  areaOutlinesFrom,
  cachedExtract,
  loadAreas,
  loadWards,
  type Area,
  type AreaOutlines,
  type OutlineShape,
  type SourceDefinition,
  type WardUnit,
} from '@scm/crawler'
import type { JobHandler } from './scheduler'

/*
 * area_outlines_refresh (ADR 0067): the map's areas from the official unit list and the outlines of
 * the cached OSM extract. It looks every hour and builds only when the extract is another one
 * (about half a minute). Before the first download the units are there without outlines.
 */

/** Raise it when the shapes are built differently: every row is then written again. */
const FORMAT = 1

const boxOf = (b: OutlineShape['frame']): AreaBox => ({
  minLat: b.south,
  minLng: b.west,
  maxLat: b.north,
  maxLng: b.east,
})

export function areaRows(
  units: readonly WardUnit[],
  outlines: AreaOutlines | null,
): MapAreaInput[] {
  const code = (id: string) => PROVINCE_CODES[ProvinceId.parse(id)]
  const shape = (s: OutlineShape | undefined, neighbours: string[]): MapAreaInput['shape'] =>
    s ? { ...s, frame: boxOf(s.frame), neighbours } : null
  const provinces = ProvinceId.options.map((id): MapAreaInput => {
    const s = outlines?.provinces.get(id)
    return {
      code: code(id),
      kind: 'province',
      provinceId: id,
      name: '',
      shape: shape(s, s?.neighbours.map(code) ?? []),
    }
  })
  return [
    ...provinces,
    ...units.map((u): MapAreaInput => {
      const s = outlines?.wards.get(u.code)
      return {
        code: u.code,
        kind: u.kind,
        provinceId: ProvinceId.parse(u.provinceId),
        name: u.name,
        shape: shape(s, s?.neighbours ?? []),
      }
    }),
  ]
}

/** The folder of the enabled osm_extract source: each source keeps its files in its own. */
export function extractDir(
  rows: readonly SourceDefinition[],
  cacheDir: string | null,
): string | null {
  const def = rows.find((r) => r.adapter === 'osm_extract' && r.enabled)
  return def && cacheDir ? join(cacheDir, def.id) : null
}

export function areaOutlinesHandler(deps: {
  db: Database
  /** Where the OSM extract is kept, or null without a cache. */
  extractDir: string | null
  areas?: readonly Area[]
  units?: readonly WardUnit[]
  build?: typeof areaOutlinesFrom
}): JobHandler {
  return async () => {
    const stored = await mapAreasVersion(deps.db)
    const extract = deps.extractDir ? await cachedExtract(deps.extractDir) : null
    const version = extract ? `osm-${extract.md5}-f${FORMAT}` : `names-f${FORMAT}`
    // Outlines we have stay when the cache is gone: names alone never replace them.
    if (stored === version || (!extract && stored?.startsWith('osm-'))) return { built: 0 }
    const units = deps.units ?? loadWards().units
    const outlines = extract
      ? await (deps.build ?? areaOutlinesFrom)(extract, { units, areas: deps.areas ?? loadAreas() })
      : null
    const written = await replaceMapAreas(deps.db, { version, areas: areaRows(units, outlines) })
    return {
      built: 1,
      ...written,
      outlinesCutDown: Object.keys(outlines?.leftOut ?? {}).length,
    }
  }
}
