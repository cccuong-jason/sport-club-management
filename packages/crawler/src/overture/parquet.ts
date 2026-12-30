import { zstdDecompressSync } from 'node:zlib'
import { parquetMetadataAsync, parquetReadObjects, type FileMetaData } from 'hyparquet'
import { CrawlError } from '../errors'
import type { Box } from '../osm-extract/geometry'

/*
 * The only file that knows Parquet (ADR 0073): reads chosen columns of chosen row groups of a
 * remote GeoParquet file by byte range. The file's footer lists every row group with the box of
 * its places, so only the groups that touch the wanted boxes are read, and of those only the
 * wanted columns: a few hundred MB of a 13 GB release, one group in memory at a time.
 */

export type RangeReader = {
  /** Bytes [start, end) of the file. */
  read(start: number, end: number): Promise<ArrayBuffer>
  readonly size: number
}

type RowGroup = FileMetaData['row_groups'][number]
export type GroupRef = { index: number; rowStart: number; rows: number; box: Box }

const BBOX = {
  west: ['bbox.xmin', 'min_value'],
  south: ['bbox.ymin', 'min_value'],
  east: ['bbox.xmax', 'max_value'],
  north: ['bbox.ymax', 'max_value'],
} as const

function groupBox(g: RowGroup): Box {
  const side = ([path, stat]: readonly [string, 'min_value' | 'max_value']) => {
    const v = g.columns.find((c) => c.meta_data?.path_in_schema.join('.') === path)?.meta_data
      ?.statistics?.[stat]
    if (typeof v !== 'number') throw new CrawlError('upstream_invalid', false)
    return v
  }
  return {
    west: side(BBOX.west),
    south: side(BBOX.south),
    east: side(BBOX.east),
    north: side(BBOX.north),
  }
}

export async function openPlaces(file: RangeReader) {
  const metadata = await parquetMetadataAsync({
    byteLength: file.size,
    slice: (start, end = file.size) => file.read(start, end),
  })
  const groups: GroupRef[] = []
  let rowStart = 0
  metadata.row_groups.forEach((g, index) => {
    const rows = Number(g.num_rows)
    groups.push({ index, rowStart, rows, box: groupBox(g) })
    rowStart += rows
  })
  return { metadata, groups }
}

const compressors = {
  ZSTD: (input: Uint8Array): Uint8Array => {
    // In Node since 22.15; the worker image and CI are newer.
    if (typeof zstdDecompressSync !== 'function') throw new CrawlError('zstd_unsupported', false)
    return new Uint8Array(zstdDecompressSync(input))
  },
}

export async function readGroup(
  file: RangeReader,
  metadata: FileMetaData,
  group: GroupRef,
  columns: string[],
): Promise<Record<string, unknown>[]> {
  // hyparquet asks for the byte ranges of the wanted columns only, neighbours joined.
  return parquetReadObjects({
    file: { byteLength: file.size, slice: (start, end = file.size) => file.read(start, end) },
    metadata,
    columns,
    rowStart: group.rowStart,
    rowEnd: group.rowStart + group.rows,
    compressors,
  })
}
