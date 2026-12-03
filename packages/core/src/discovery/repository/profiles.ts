import {
  DiscoveryProfileInput,
  MatchPitchType,
  type DiscoveryProfile,
  type DiscoveryProfileInput as DiscoveryProfileInputType,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { withClub, type Database } from '../../db/client'
import type { ClubContext } from '../../domain/context'
import { notFound, requireAdmin } from '../../repositories/guards'
import { rowsOf } from '../../venue-truth/repository/tx'
import { toDate, toNum } from './tx'

type ProfileRow = {
  club_id: string
  discoverable: boolean
  lat: number
  lng: number
  area_label: string | null
  pitch_types: string[] | string
  updated_at: Date | string
}

function toProfile(r: ProfileRow): DiscoveryProfile {
  const raw = Array.isArray(r.pitch_types)
    ? r.pitch_types
    : r.pitch_types
        .replace(/^\{|\}$/g, '')
        .split(',')
        .filter(Boolean)
  return {
    clubId: r.club_id,
    discoverable: r.discoverable,
    home: { lat: toNum(r.lat), lng: toNum(r.lng) },
    areaLabel: r.area_label,
    pitchTypes: raw.filter((p): p is MatchPitchType => MatchPitchType.safeParse(p).success),
    updatedAt: toDate(r.updated_at)!.toISOString(),
  }
}

const SELECT = sql`select club_id, discoverable, ST_Y(home_location::geometry) as lat,
  ST_X(home_location::geometry) as lng, area_label, pitch_types, updated_at
  from club_discovery_profiles`

/** The club's own profile (members). Other clubs never read coordinates. */
export async function getDiscoveryProfile(
  db: Database,
  ctx: ClubContext,
): Promise<DiscoveryProfile> {
  return withClub(db, ctx, async (tx) => {
    const [row] = rowsOf<ProfileRow>(await tx.execute(sql`${SELECT} where club_id = ${ctx.clubId}`))
    if (!row) throw notFound('Discovery profile')
    return toProfile(row)
  })
}

/** Creates or replaces the club's profile (admins). Idempotent for the same input. */
export async function setDiscoveryProfile(
  db: Database,
  ctx: ClubContext,
  input: DiscoveryProfileInputType,
): Promise<DiscoveryProfile> {
  requireAdmin(ctx)
  const p = DiscoveryProfileInput.parse(input)
  const pitchTypes = [...new Set(p.pitchTypes)].sort()
  const arr = pitchTypes.length
    ? sql`array[${sql.join(
        pitchTypes.map((t) => sql`${t}`),
        sql`, `,
      )}]::text[]`
    : sql`'{}'::text[]`
  return withClub(db, ctx, async (tx) => {
    await tx.execute(sql`
      insert into club_discovery_profiles (club_id, discoverable, home_location, area_label, pitch_types, updated_by)
      values (${ctx.clubId}, ${p.discoverable},
        ST_SetSRID(ST_MakePoint(${p.home.lng}::float8, ${p.home.lat}::float8), 4326)::geography,
        ${p.areaLabel ?? null}, ${arr}, ${ctx.userId})
      on conflict (club_id) do update set discoverable = excluded.discoverable,
        home_location = excluded.home_location, area_label = excluded.area_label,
        pitch_types = excluded.pitch_types, updated_by = excluded.updated_by, updated_at = now()`)
    const [row] = rowsOf<ProfileRow>(await tx.execute(sql`${SELECT} where club_id = ${ctx.clubId}`))
    return toProfile(row!)
  })
}
