import { z } from 'zod'
import areasJson from '../config/areas.json'
import { fold } from './text'

/*
 * Crawl areas: a city or district as a bounding box (and optionally a polygon),
 * split into a grid of cells sized for Places text search. Places returns at
 * most 60 results per query, so dense districts need small cells.
 */

const cron = z.string().regex(/^(\S+\s+){4}\S+$/, 'Expected a 5-field cron expression')

export const BBox = z
  .object({
    south: z.number().min(-90).max(90),
    west: z.number().min(-180).max(180),
    north: z.number().min(-90).max(90),
    east: z.number().min(-180).max(180),
  })
  .refine((b) => b.north > b.south && b.east > b.west, 'north > south and east > west')
export type BBox = z.infer<typeof BBox>

export const LatLng = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)])

export const Area = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,64}$/),
  /** Display name; data, may be Vietnamese. */
  name: z.string().min(1),
  /** English name, for logs and operators. */
  nameEn: z.string().min(1).nullable().default(null),
  /** A province or centrally-run city (the 34 units since July 2025), or a smaller trial area. */
  kind: z.enum(['province', 'city', 'district']).default('district'),
  /** The province a district area belongs to. */
  province: z
    .string()
    .regex(/^[a-z0-9-]{2,64}$/)
    .nullable()
    .default(null),
  /** Former provinces merged into this one (still written in addresses); data, Vietnamese. */
  legacyProvinces: z.array(z.string().min(1)).default([]),
  /** District-level place names, used as search input only; data, Vietnamese. */
  localities: z.array(z.string().min(1)).default([]),
  /** True while the bbox is a hand-drawn approximation. */
  approximate: z.boolean().default(false),
  bbox: BBox,
  /** Optional outline as [lat, lng] points; cells outside it are dropped. */
  polygon: z.array(LatLng).min(3).nullable().default(null),
  cellSizeKm: z.number().min(0.2).max(20).default(2),
  /** Cron per source for scheduled recrawls; null or missing means none. */
  recrawl: z.record(z.string(), cron.nullable()).default({}),
  /** Start URLs for the web_page source. */
  seeds: z.array(z.url()).default([]),
})
export type Area = z.infer<typeof Area>

export const AreasConfig = z
  .object({ areas: z.array(Area).min(1) })
  .refine(
    (c) => new Set(c.areas.map((a) => a.id)).size === c.areas.length,
    'Area ids must be unique',
  )

export function loadAreas(json: unknown = areasJson): Area[] {
  return AreasConfig.parse(json).areas
}

export function findArea(areas: Area[], id: string): Area | null {
  return areas.find((a) => a.id === id) ?? null
}

export type Cell = {
  index: number
  /** Stable key for per-cell state: the cell size is part of it, so resizing starts fresh. */
  key: string
  bbox: BBox
  center: { lat: number; lng: number }
}

export type GridOptions = {
  /** Overrides the area's cell size (a source may want bigger cells). */
  cellSizeKm?: number
  /** Cells for which this returns false are dropped (outside Vietnam). */
  keep?: (b: BBox) => boolean
}

export const cellKey = (sizeKm: number, index: number) => `g${sizeKm}:${index}`

const KM_PER_DEG_LAT = 110.574
const kmPerDegLng = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180)

/** Ray casting; points are [lat, lng]. */
export function pointInPolygon(lat: number, lng: number, polygon: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i]!
    const [yj, xj] = polygon[j]!
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function cellTouchesPolygon(b: BBox, polygon: [number, number][]): boolean {
  const corners: [number, number][] = [
    [b.south, b.west],
    [b.south, b.east],
    [b.north, b.west],
    [b.north, b.east],
    [(b.south + b.north) / 2, (b.west + b.east) / 2],
  ]
  if (corners.some(([la, ln]) => pointInPolygon(la, ln, polygon))) return true
  return polygon.some(([la, ln]) => la >= b.south && la <= b.north && ln >= b.west && ln <= b.east)
}

/**
 * Splits an area into cells of about cellSizeKm x cellSizeKm. Cells at the
 * east and north edges are clipped to the bbox. With a polygon, cells that do
 * not touch it are dropped. Indices are stable for a given config.
 */
export function gridCells(area: Area, opts: GridOptions = {}): Cell[] {
  const { bbox } = area
  const cellSizeKm = opts.cellSizeKm ?? area.cellSizeKm
  const midLat = (bbox.south + bbox.north) / 2
  const dLat = cellSizeKm / KM_PER_DEG_LAT
  const dLng = cellSizeKm / kmPerDegLng(midLat)
  const rows = Math.max(1, Math.ceil((bbox.north - bbox.south) / dLat - 1e-9))
  const cols = Math.max(1, Math.ceil((bbox.east - bbox.west) / dLng - 1e-9))
  const cells: Cell[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const b: BBox = {
        south: bbox.south + r * dLat,
        west: bbox.west + c * dLng,
        north: Math.min(bbox.north, bbox.south + (r + 1) * dLat),
        east: Math.min(bbox.east, bbox.west + (c + 1) * dLng),
      }
      const index = r * cols + c
      if (area.polygon && !cellTouchesPolygon(b, area.polygon as [number, number][])) continue
      if (opts.keep && !opts.keep(b)) continue
      cells.push({
        index,
        key: cellKey(cellSizeKm, index),
        bbox: b,
        center: { lat: (b.south + b.north) / 2, lng: (b.west + b.east) / 2 },
      })
    }
  }
  return cells
}

/**
 * A unit of discovery work with its own state row (crawl_cells): a grid cell for map
 * sources, or a locality (a district-level name) for search sources. Keys are stable for a
 * given config, so a nationwide crawl resumes where it stopped.
 */
export type WorkUnit =
  | { kind: 'grid'; key: string; cell: Cell }
  | { kind: 'locality'; key: string; locality: string; index: number }

/** Key of a locality unit: its position would shift when the list changes, the name does not. */
export const localityKey = (name: string) =>
  `l:${fold(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)}`

/**
 * A province or city as one locality unit (its own name), then each locality. A district
 * area (an English working name) is only its localities, or its name when it lists none.
 */
export function localityUnits(area: Area): WorkUnit[] {
  const names =
    area.kind === 'district'
      ? area.localities.length
        ? area.localities
        : [area.name]
      : [area.name, ...area.localities]
  const seen = new Set<string>()
  const out: WorkUnit[] = []
  names.forEach((locality, index) => {
    const key = localityKey(locality)
    if (seen.has(key)) return
    seen.add(key)
    out.push({ kind: 'locality', key, locality, index })
  })
  return out
}

export function gridUnits(area: Area, opts: GridOptions = {}): WorkUnit[] {
  return gridCells(area, opts).map((cell) => ({ kind: 'grid', key: cell.key, cell }))
}
