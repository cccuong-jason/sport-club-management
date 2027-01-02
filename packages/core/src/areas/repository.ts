import {
  AreaCode,
  AreaMark,
  OSM_ATTRIBUTION,
  PROVINCE_CODES,
  type AreaBox,
  type MapAreaKind,
  type AreaList,
  type AreaOutline,
  type AreaSummary,
  type ProvinceId,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import type { Database } from '../db/client'
import { withDiscoveryReader } from '../discovery/repository/tx'
import { DomainError } from '../domain/context'
import { rowsOf, withVenueWriter } from '../venue-truth/repository/tx'

/*
 * Areas of the map (ADR 0067): public reads of map_areas, and the worker's replacement of it.
 * Global data like venues, so no ClubContext.
 */

type Row = {
  code: string
  kind: MapAreaKind
  province_id: string
  name: string
  min_lat: number | null
  min_lng: number | null
  max_lat: number | null
  max_lng: number | null
  mark: unknown
}

const SUMMARY = sql`a.code, a.kind, a.province_id, a.name, a.min_lat, a.min_lng, a.max_lat, a.max_lng, a.mark`

const json = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v)
const markOf = (v: unknown) => (v === null ? null : AreaMark.parse(json(v)))

const summary = (r: Row): AreaSummary => ({
  code: r.code,
  kind: r.kind,
  provinceId: r.province_id as ProvinceId,
  name: r.name,
  frame:
    r.min_lat === null
      ? null
      : {
          minLat: r.min_lat,
          minLng: r.min_lng!,
          maxLat: r.max_lat!,
          maxLng: r.max_lng!,
        },
  mark: markOf(r.mark),
})

/** The provinces, or the units of one, by code. */
export async function listAreas(
  db: Database,
  q: { province?: ProvinceId } = {},
): Promise<AreaList> {
  const where = q.province
    ? sql`a.province_id = ${q.province} and a.kind <> 'province'`
    : sql`a.kind = 'province'`
  return withDiscoveryReader(db, async (tx) => ({
    items: rowsOf<Row>(
      await tx.execute(sql`select ${SUMMARY} from map_areas a where ${where} order by a.code`),
    ).map(summary),
  }))
}

export type AreaName = Pick<AreaSummary, 'code' | 'kind' | 'provinceId' | 'name'>

/** Every ward, commune and special zone by name, for a search over all of them. */
export async function listUnitNames(db: Database): Promise<AreaName[]> {
  return withDiscoveryReader(db, async (tx) =>
    rowsOf<Pick<Row, 'code' | 'kind' | 'province_id' | 'name'>>(
      await tx.execute(
        sql`select code, kind, province_id, name from map_areas where kind <> 'province' order by code`,
      ),
    ).map((r) => ({
      code: r.code,
      kind: r.kind,
      provinceId: r.province_id as ProvinceId,
      name: r.name,
    })),
  )
}

/** Areas by code, for a page that names them; unknown and malformed codes are left out. */
export async function areasByCode(
  db: Database,
  codes: readonly string[],
): Promise<Map<string, AreaSummary>> {
  const known = [...new Set(codes)].filter((c) => AreaCode.safeParse(c).success)
  if (known.length === 0) return new Map()
  const rows = await withDiscoveryReader(db, async (tx) =>
    rowsOf<Row>(
      await tx.execute(
        sql`select ${SUMMARY} from map_areas a where a.code in (${sql.join(
          known.map((c) => sql`${c}`),
          sql`, `,
        )})`,
      ),
    ),
  )
  return new Map(rows.map((r) => [r.code, summary(r)]))
}

/** One area with its outline (null where OSM has none) and its neighbours, longest border first. */
export async function getAreaOutline(db: Database, code: string): Promise<AreaOutline> {
  if (!AreaCode.safeParse(code).success) {
    throw new DomainError('validation_failed', 'Expected a GSO code')
  }
  return withDiscoveryReader(db, async (tx) => {
    const [r] = rowsOf<
      Row & { version: string; outline: unknown; around: unknown; neighbours: string[] }
    >(
      await tx.execute(sql`
        select ${SUMMARY}, a.version, to_json(a.neighbours) as neighbours,
          ST_AsGeoJSON(a.outline, 5) as outline, ST_AsGeoJSON(a.around, 5) as around
        from map_areas a where a.code = ${code}`),
    )
    if (!r) throw new DomainError('not_found', 'No such area')
    const order = json(r.neighbours) as string[]
    const beside = order.length
      ? rowsOf<Pick<Row, 'code' | 'kind' | 'name' | 'mark'>>(
          await tx.execute(sql`
            select a.code, a.kind, a.name, a.mark from map_areas a
            where a.code in (${sql.join(
              order.map((c) => sql`${c}`),
              sql`, `,
            )})`),
        )
      : []
    const coordinates = <T>(v: unknown) =>
      v === null ? null : ((json(v) as { coordinates: T }).coordinates as T)
    return {
      ...summary(r),
      version: r.version,
      polygons: coordinates<[number, number][][][]>(r.outline),
      around: coordinates<[number, number][][]>(r.around) ?? [],
      neighbours: beside
        .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code))
        .map((n) => ({ code: n.code, kind: n.kind, name: n.name, mark: markOf(n.mark) })),
      attribution: OSM_ATTRIBUTION,
    }
  })
}

/** The unit each point stands in, in order; null outside every outline. */
export async function unitsAt(
  db: Database,
  points: readonly { lat: number; lng: number }[],
): Promise<(string | null)[]> {
  if (points.length === 0) return []
  const list = JSON.stringify(points.map((p, i) => ({ i, lat: p.lat, lng: p.lng })))
  const rows = await withDiscoveryReader(db, async (tx) =>
    rowsOf<{ i: number | string; code: string }>(
      await tx.execute(sql`
        select p.i, min(a.code) as code
        from jsonb_to_recordset(${list}::jsonb) as p(i int, lat float8, lng float8)
        join map_areas a on a.kind <> 'province'
          and ST_Covers(a.outline, ST_SetSRID(ST_MakePoint(p.lng, p.lat), 4326))
        group by p.i`),
    ),
  )
  const out: (string | null)[] = points.map(() => null)
  for (const r of rows) out[Number(r.i)] = r.code
  return out
}

/** Whether each point lies in the outline of `code`, in order: the same rule as `insideArea`. */
export async function pointsInArea(
  db: Database,
  code: string,
  points: readonly { lat: number; lng: number }[],
): Promise<boolean[]> {
  if (points.length === 0) return []
  const list = JSON.stringify(points.map((p, i) => ({ i, lat: p.lat, lng: p.lng })))
  const rows = await withDiscoveryReader(db, async (tx) =>
    rowsOf<{ i: number | string }>(
      await tx.execute(sql`
        select p.i from jsonb_to_recordset(${list}::jsonb) as p(i int, lat float8, lng float8)
        where ${insideArea(code, sql`p.lat`, sql`p.lng`)}`),
    ),
  )
  const inside = new Set(rows.map((r) => Number(r.i)))
  return points.map((_, i) => inside.has(i))
}

/**
 * For each point the metres to the nearest of the areas `codes` (0 inside one), null when none of
 * them has an outline; and the codes without one (ADR 0098).
 */
export async function distancesToAreas(
  db: Database,
  codes: readonly string[],
  points: readonly { lat: number; lng: number }[],
): Promise<{ distancesM: (number | null)[]; missing: string[] }> {
  const known = [...new Set(codes)].filter((c) => AreaCode.safeParse(c).success)
  const none = points.map(() => null)
  if (known.length === 0) return { distancesM: none, missing: [...codes] }
  const list = JSON.stringify(points.map((p, i) => ({ i, lat: p.lat, lng: p.lng })))
  const among = sql.join(
    known.map((c) => sql`${c}`),
    sql`, `,
  )
  return withDiscoveryReader(db, async (tx) => {
    const drawn = new Set(
      rowsOf<{ code: string }>(
        await tx.execute(
          sql`select code from map_areas where code in (${among}) and outline is not null`,
        ),
      ).map((r) => r.code),
    )
    const missing = codes.filter((c) => !drawn.has(c))
    if (drawn.size === 0 || points.length === 0) return { distancesM: none, missing }
    const rows = rowsOf<{ i: number | string; m: number | string }>(
      await tx.execute(sql`
        select p.i, min(ST_Distance(a.outline::geography,
          ST_SetSRID(ST_MakePoint(p.lng, p.lat), 4326)::geography)) as m
        from jsonb_to_recordset(${list}::jsonb) as p(i int, lat float8, lng float8)
        join map_areas a on a.code in (${among}) and a.outline is not null
        group by p.i`),
    )
    const distancesM: (number | null)[] = [...none]
    for (const r of rows) distancesM[Number(r.i)] = Number(r.m)
    return { distancesM, missing }
  })
}

/** SQL: the point lies in the outline of `code`. An area without an outline holds nothing. */
export const insideArea = (code: string, lat: SQL, lng: SQL): SQL =>
  sql`exists (select 1 from map_areas ma where ma.code = ${code}
    and ST_Covers(ma.outline, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)))`

// ---------------------------------------------------------------------------
// Written by the worker

export type MapAreaInput = {
  code: string
  kind: MapAreaKind
  provinceId: ProvinceId
  name: string
  shape: {
    polygons: readonly (readonly (readonly (readonly [number, number])[])[])[]
    around: readonly (readonly (readonly [number, number])[])[]
    neighbours: readonly string[]
    frame: AreaBox
    mark: AreaMark
  } | null
}

export const AREAS_ACTOR = { kind: 'service', id: 'area_outlines_refresh' } as const
const BATCH = 100

/** The version the table holds, or null while it is empty. */
export async function mapAreasVersion(db: Database): Promise<string | null> {
  return withDiscoveryReader(db, async (tx) => {
    const [r] = rowsOf<{ version: string }>(
      await tx.execute(sql`select version from map_areas order by code limit 1`),
    )
    return r?.version ?? null
  })
}

const geoJson = (type: 'MultiPolygon' | 'MultiLineString', coordinates: unknown) =>
  sql`ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify({ type, coordinates })}::text), 4326)`

/**
 * Replaces every area in one transaction: readers see the former data or the new, never a mix of
 * two extracts whose borders do not fit.
 */
export async function replaceMapAreas(
  db: Database,
  input: { version: string; areas: readonly MapAreaInput[] },
): Promise<{ areas: number; outlines: number }> {
  for (const a of input.areas) {
    AreaCode.parse(a.code)
    if (a.kind === 'province' && PROVINCE_CODES[a.provinceId] !== a.code)
      throw new DomainError('validation_failed', `Province ${a.provinceId} is not ${a.code}`)
  }
  await withVenueWriter(db, AREAS_ACTOR, async (tx) => {
    await tx.execute(sql`delete from map_areas`)
    for (let i = 0; i < input.areas.length; i += BATCH) {
      const rows = input.areas.slice(i, i + BATCH).map((a) => {
        const s = a.shape
        return sql`(${a.code}, ${a.kind}, ${a.provinceId}, ${a.name}, ${input.version},
          ${s ? geoJson('MultiPolygon', s.polygons) : null},
          ${s?.around.length ? geoJson('MultiLineString', s.around) : null},
          array(select jsonb_array_elements_text(${JSON.stringify(s?.neighbours ?? [])}::jsonb)),
          ${s?.frame.minLat ?? null}::float8, ${s?.frame.minLng ?? null}::float8,
          ${s?.frame.maxLat ?? null}::float8, ${s?.frame.maxLng ?? null}::float8,
          ${s ? JSON.stringify(s.mark) : null}::jsonb)`
      })
      await tx.execute(sql`
        insert into map_areas (code, kind, province_id, name, version, outline, around, neighbours,
          min_lat, min_lng, max_lat, max_lng, mark)
        values ${sql.join(rows, sql`, `)}`)
    }
  })
  return {
    areas: input.areas.length,
    outlines: input.areas.filter((a) => a.shape).length,
  }
}
