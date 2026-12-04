import { gzipSync } from 'node:zlib'
import type { Storage } from '../storage'
import type { RetentionTable } from './domain/retention'

/*
 * Where retention puts rows before deleting them (ADR 0031). Optional: without an archive
 * the rows are simply deleted. A put that throws leaves the batch in the database.
 */

export interface RetentionArchive {
  put(table: RetentionTable, key: string, rows: readonly Record<string, unknown>[]): Promise<void>
}

/** Gzipped JSON lines in a (private) storage bucket: R2 in production, disk in dev. */
export function storageRetentionArchive(storage: Storage): RetentionArchive {
  return {
    async put(_table, key, rows) {
      const lines = rows.map((r) => JSON.stringify(r)).join('\n')
      await storage.put(key, gzipSync(Buffer.from(`${lines}\n`, 'utf8')), 'application/gzip')
    },
  }
}

/** In memory (tests); `failNext` makes the next put throw. */
export function memoryRetentionArchive() {
  const objects = new Map<string, { table: RetentionTable; rows: Record<string, unknown>[] }>()
  let fail = 0
  return {
    objects,
    failNext(n = 1) {
      fail = n
    },
    async put(table: RetentionTable, key: string, rows: readonly Record<string, unknown>[]) {
      if (fail > 0) {
        fail--
        throw new Error('archive unavailable')
      }
      objects.set(key, { table, rows: [...rows] })
    },
  } satisfies RetentionArchive & Record<string, unknown>
}
