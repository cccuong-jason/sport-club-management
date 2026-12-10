import { asc } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { crawlAreas } from '../../db/ops-portal-schema'
import { withOpsPortal } from './tx'

/** Crawl areas the worker copied from areas.json (ADR 0044), for the run form. */
export type OpsArea = {
  id: string
  name: string
  nameEn: string | null
  kind: string
  provinceId: string | null
}

export async function listOpsAreas(db: Database): Promise<OpsArea[]> {
  return withOpsPortal(db, (tx) =>
    tx
      .select({
        id: crawlAreas.id,
        name: crawlAreas.name,
        nameEn: crawlAreas.nameEn,
        kind: crawlAreas.kind,
        provinceId: crawlAreas.provinceId,
      })
      .from(crawlAreas)
      .orderBy(asc(crawlAreas.id)),
  )
}
