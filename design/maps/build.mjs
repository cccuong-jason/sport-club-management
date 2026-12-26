#!/usr/bin/env node
/*
 * Draws the landing's cities (ADR 0063): rivers, lakes and the areas people name, as a few straight
 * lines each, into apps/web/src/lib/city-shapes.ts.
 *
 *   node design/maps/build.mjs <ward-shapes-*.json>
 *
 * Sources, both already used by the app:
 *   - OpenStreetMap ward outlines (ODbL), the file the crawler keeps in CRAWL_CACHE_DIR (ADR 0047);
 *   - the water of OpenFreeMap's vector tiles (OpenMapTiles schema, OSM data; ADR 0055).
 * Everything is painted on one grid and traced from it, so neighbours share their border and the
 * result keeps true positions (within about 150 m). The page shows the credit.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const TILES = 'https://tiles.openfreemap.org/planet'
const ZOOM = 12
/** One grid cell, and one unit of the drawing, in kilometres. */
const CELL = 0.04
const UNIT = 0.05

/*
 * The areas are the former districts, which people still say, each as the wards it became in July
 * 2025 (GSO codes; the codes of a former district are one block).
 */
const CITIES = {
  'ho-chi-minh-city': {
    box: { n: 10.905, s: 10.685, w: 106.56, e: 106.87 },
    areas: {
      'quan-1': [26737, 26740, 26743, 26758],
      'quan-3': [27139, 27142, 27154],
      'quan-4': [27259, 27265, 27286],
      'quan-5': [27301, 27316, 27343],
      'quan-6': [27349, 27364, 27367, 27373],
      'quan-7': [27475, 27478, 27484, 27487],
      'quan-8': [27418, 27424, 27427],
      'quan-10': [27163, 27169, 27190],
      'quan-11': [27211, 27226, 27232, 27238],
      'quan-12': [26767, 26773, 26782, 26785, 26791],
      'binh-tan': [27439, 27442, 27448, 27457, 27460],
      'binh-thanh': [26905, 26911, 26929, 26944, 26956],
      'go-vap': [26876, 26878, 26882, 26884, 26890, 26898],
      'phu-nhuan': [27043, 27058, 27073],
      'tan-binh': [26968, 26977, 26983, 26995, 27004, 27007],
      'tan-phu': [27013, 27019, 27022, 27028, 27031],
      'thu-duc': [
        26800, 26803, 26809, 26824, 26833, 26842, 26848, 26857, 26860, 27094, 27097, 27112,
      ],
    },
  },
  'ha-noi': {
    box: { n: 21.12, s: 20.925, w: 105.71, e: 105.96 },
    areas: {
      'ba-dinh': [4, 8, 25],
      'hoan-kiem': [70, 82],
      'tay-ho': [91, 103],
      'long-bien': [118, 127, 136, 145],
      'cau-giay': [160, 166, 175],
      'dong-da': [190, 199, 226, 229, 235],
      'hai-ba-trung': [256, 283, 292],
      'hoang-mai': [301, 316, 322, 328, 331, 337, 340],
      'thanh-xuan': [352, 364, 367],
      'bac-tu-liem': [598, 602, 611, 613, 619],
      'nam-tu-liem': [592, 622, 634, 637],
      'ha-dong': [9552, 9556, 9562, 9568, 9886],
    },
  },
}

const [file] = process.argv.slice(2)
if (!file) throw new Error('usage: build.mjs <ward-shapes-*.json>')
const wards = new Map(
  JSON.parse(readFileSync(file, 'utf8')).shapes.map((s) => [Number(s.code), s.rings]),
)

/** The vector tile reader comes with maplibre-gl; it is not a dependency of its own. */
async function fromStore(name, entry) {
  const store = `${ROOT}node_modules/.pnpm/`
  const dir = readdirSync(store).find((d) => d.startsWith(`${name.replace('/', '+')}@`))
  return import(`${store}${dir}/node_modules/${name}/${entry}`)
}
const { VectorTile } = await fromStore('@mapbox/vector-tile', 'index.js')
const pbf = await fromStore('pbf', 'index.js')
const Pbf = pbf.default ?? pbf.PbfReader

// ---- the grid -----------------------------------------------------------------------------

function gridOf({ n, s, w, e }) {
  const kmLat = 110.6
  const kmLng = 111.32 * Math.cos((((n + s) / 2) * Math.PI) / 180)
  const cols = Math.round(((e - w) * kmLng) / CELL)
  const rows = Math.round(((n - s) * kmLat) / CELL)
  return {
    cols,
    rows,
    kmLat,
    kmLng,
    cells: () => new Uint8Array(cols * rows),
    /** Column and row of a position, as fractions. */
    at: (lat, lng) => [((lng - w) * kmLng) / CELL, ((n - lat) * kmLat) / CELL],
  }
}

/** Fills the rings (even-odd, so holes and islands need no roles) with a label. */
function fill(grid, cells, rings, label) {
  for (let row = 0; row < grid.rows; row++) {
    const y = row + 0.5
    const cuts = []
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i]
        const [x2, y2] = ring[(i + 1) % ring.length]
        if (y1 > y !== y2 > y) cuts.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1))
      }
    cuts.sort((a, b) => a - b)
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const from = Math.max(0, Math.ceil(cuts[i] - 0.5))
      const to = Math.min(grid.cols - 1, Math.floor(cuts[i + 1] - 0.5))
      for (let col = from; col <= to; col++) cells[row * grid.cols + col] = label
    }
  }
}

async function water(grid, box) {
  const { tiles } = await (await fetch(TILES)).json()
  const tile = (lat, lng) => [
    Math.floor(((lng + 180) / 360) * 2 ** ZOOM),
    Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** ZOOM),
  ]
  const [x1, y1] = tile(box.n, box.w)
  const [x2, y2] = tile(box.s, box.e)
  const cells = grid.cells()
  for (let x = x1; x <= x2; x++)
    for (let y = y1; y <= y2; y++) {
      const url = tiles[0].replace('{z}', ZOOM).replace('{x}', x).replace('{y}', y)
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${url}: ${res.status}`)
      const { water: layer } = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())))
        .layers
      for (let i = 0; layer && i < layer.length; i++) {
        const shape = layer.feature(i)
        if (shape.properties.intermittent || shape.properties.class === 'swimming_pool') continue
        const rings = shape.loadGeometry().map((ring) =>
          ring.map((p) => {
            const world = 2 ** ZOOM
            const lng = ((x + p.x / shape.extent) / world) * 360 - 180
            const lat =
              (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p.y / shape.extent)) / world))) * 180) /
              Math.PI
            return grid.at(lat, lng)
          }),
        )
        fill(grid, cells, rings, 1)
      }
    }
  return opened(grid, cells)
}

/** Without what is one cell wide: ditches would only be scratches on a small map. */
function opened({ cols, rows, cells: empty }, cells) {
  const out = empty()
  for (let r = 0; r + 1 < rows; r++)
    for (let c = 0; c + 1 < cols; c++) {
      const block = [r * cols + c, r * cols + c + 1, (r + 1) * cols + c, (r + 1) * cols + c + 1]
      if (block.every((i) => cells[i])) for (const i of block) out[i] = 1
    }
  return out
}

// ---- from the grid to lines -------------------------------------------------------------

function simplify(points, tolerance) {
  if (points.length < 3) return points
  const [ax, ay] = points[0]
  const [bx, by] = points[points.length - 1]
  const length = Math.hypot(bx - ax, by - ay)
  let far = 0
  let at = 0
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i]
    const d = length
      ? Math.abs((by - ay) * px - (bx - ax) * py + bx * ay - by * ax) / length
      : Math.hypot(px - ax, py - ay)
    if (d > far) [far, at] = [d, i]
  }
  if (far <= tolerance) return [points[0], points[points.length - 1]]
  return [
    ...simplify(points.slice(0, at + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(at), tolerance),
  ]
}

/** Every label's rings; the line between two labels is simplified once, so both sides agree. */
function trace(grid, cells, toleranceKm) {
  const { cols, rows } = grid
  const label = (c, r) => (c < 0 || r < 0 || c >= cols || r >= rows ? 0 : cells[r * cols + c])
  const edges = new Map()
  const link = (a, b, sides) => {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      if (!edges.has(from)) edges.set(from, [])
      edges.get(from).push({ to, sides })
    }
  }
  const id = (c, r) => r * (cols + 1) + c
  const pair = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`)
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      const here = label(c, r)
      const left = label(c - 1, r)
      const up = label(c, r - 1)
      if (here !== left) link(id(c, r), id(c, r + 1), pair(here, left))
      if (here !== up) link(id(c, r), id(c + 1, r), pair(here, up))
    }
  const isNode = (p) => {
    const e = edges.get(p)
    return e.length !== 2 || e[0].sides !== e[1].sides
  }
  const used = new Set()
  const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`)
  const arcs = []
  const walk = (start, first) => {
    const line = [start]
    let previous = start
    let next = first
    for (;;) {
      used.add(key(previous, next.to))
      line.push(next.to)
      if (next.to === start || isNode(next.to)) break
      const on = edges.get(next.to).find((e) => !used.has(key(next.to, e.to)))
      if (!on) break
      previous = next.to
      next = on
    }
    const xy = line.map((p) => [p % (cols + 1), Math.floor(p / (cols + 1))])
    const closed = line[0] === line.at(-1)
    const half = Math.floor(xy.length / 2)
    const tolerance = toleranceKm / CELL
    arcs.push({
      sides: first.sides.split(',').map(Number),
      line: closed
        ? [
            ...simplify(xy.slice(0, half + 1), tolerance).slice(0, -1),
            ...simplify(xy.slice(half), tolerance),
          ]
        : simplify(xy, tolerance),
    })
  }
  for (const [p, list] of edges)
    if (isNode(p)) for (const e of list) if (!used.has(key(p, e.to))) walk(p, e)
  for (const [p, list] of edges) for (const e of list) if (!used.has(key(p, e.to))) walk(p, e)

  const rings = new Map()
  for (const l of new Set(cells)) {
    if (!l) continue
    const left = arcs.filter((a) => a.sides.includes(l)).map((a) => a.line)
    const out = []
    while (left.length) {
      const ring = [...left.pop()]
      const same = (a, b) => a[0] === b[0] && a[1] === b[1]
      while (!same(ring[0], ring.at(-1))) {
        const i = left.findIndex((a) => same(a[0], ring.at(-1)) || same(a.at(-1), ring.at(-1)))
        if (i < 0) break
        const [arc] = left.splice(i, 1)
        ring.push(...(same(arc[0], ring.at(-1)) ? arc : [...arc].reverse()).slice(1))
      }
      out.push(ring)
    }
    rings.set(l, out)
  }
  return rings
}

const areaOf = (ring) =>
  Math.abs(
    ring.reduce((n, [x, y], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length]
      return n + x * y2 - x2 * y
    }, 0) / 2,
  ) *
  CELL *
  CELL

/** Rings as an SVG path in drawing units; specks are left out. */
function pathOf(rings, minKm2) {
  const u = (v) => Math.round((v * CELL) / UNIT)
  return rings
    .filter((r) => areaOf(r) >= minKm2)
    .map((r) => {
      const points = r.slice(0, -1).map(([x, y]) => [u(x), u(y)])
      let [x, y] = points[0]
      let d = `M${x} ${y}`
      for (const [nx, ny] of points.slice(1)) {
        if (nx === x && ny === y) continue
        d += `l${nx - x} ${ny - y}`
        ;[x, y] = [nx, ny]
      }
      return `${d}z`.replaceAll(' -', '-')
    })
    .join('')
}

const out = {}
for (const [city, { box, areas }] of Object.entries(CITIES)) {
  const grid = gridOf(box)
  const ids = Object.keys(areas)
  const cells = grid.cells()
  ids.forEach((id, i) => {
    for (const code of areas[id]) {
      const rings = wards.get(code)
      if (!rings) {
        // OSM volunteers have not drawn every ward yet; the area then ends where they stopped.
        console.warn(`${city} ${id}: no outline for ward ${code}, left out`)
        continue
      }
      const xy = rings.map((ring) =>
        Array.from({ length: ring.length / 2 }, (_, k) => grid.at(ring[2 * k], ring[2 * k + 1])),
      )
      fill(grid, cells, xy, i + 1)
    }
  })
  const shapes = trace(grid, cells, 0.14)
  const wet = trace(grid, await water(grid, box), 0.055)
  const r3 = (n) => Math.round(n * 1000) / 1000
  out[city] = {
    box,
    width: Math.round((grid.cols * CELL) / UNIT),
    height: Math.round((grid.rows * CELL) / UNIT),
    water: pathOf(wet.get(1) ?? [], 0.25),
    areas: Object.fromEntries(
      ids.map((id, i) => {
        let [n, x, y] = [0, 0, 0]
        cells.forEach((l, at) => {
          if (l !== i + 1) return
          n++
          x += (at % grid.cols) + 0.5
          y += Math.floor(at / grid.cols) + 0.5
        })
        return [
          id,
          {
            lat: r3(box.n - ((y / n) * CELL) / grid.kmLat),
            lng: r3(box.w + ((x / n) * CELL) / grid.kmLng),
            d: pathOf(shapes.get(i + 1), 0.2),
          },
        ]
      }),
    ),
  }
}
writeFileSync(
  `${ROOT}apps/web/src/lib/city-shapes.ts`,
  `/*
 * Generated by design/maps/build.mjs; do not edit. Rivers, lakes and areas of the cities the landing
 * draws, in units of 50 m from the box's north-west corner. (c) OpenStreetMap contributors (ODbL),
 * water by way of OpenMapTiles and OpenFreeMap: a page that shows them shows the credit.
 */
export const CITY_SHAPES = ${JSON.stringify(out, null, 2)} as const
`,
)
