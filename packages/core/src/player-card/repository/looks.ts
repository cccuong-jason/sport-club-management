import {
  CardLookInput,
  CardPhotoInput,
  PhotoDecisionInput,
  PhotoReportInput,
  type CardFace,
  type OwnCardFace,
  type PhotoReportReason,
  type PlayerDataExport,
} from '@scm/contract'
import { and, asc, eq, inArray, lte } from 'drizzle-orm'
import { withUser, type Database, type Tx } from '../../db/client'
import { playerProfiles } from '../../db/player-card-schema'
import {
  playerCardLooks,
  playerDesignProgress,
  playerPhotoDeletions,
  playerPhotoReports,
} from '../../db/player-strengths-schema'
import type { UserContext } from '../../domain/context'
import { assertId, notFound } from '../../repositories/guards'
import type { Storage } from '../../storage'
import { designProgress, earnedDesigns } from '../domain/designs'
import { PlayerCardError } from '../domain/errors'
import { HOUR_MS, PLAYER_CARD_RULES, type PlayerCardRules } from '../domain/rules'
import { SHARE_SLUG } from '../domain/slug'
import { prepareCardPhoto } from '../photo'
import { loadStrengths } from './strengths'
import { withCardSlug, withPlayerStats } from './tx'

/*
 * How a card looks (ADR 0076): the owner's own row (RLS), the same row through the slug of a public
 * card, and the picture. A picture has no address of its own: it is read through the card, so it is
 * seen exactly by those who may see the card. Its key never leaves the server.
 */

type LookRow = typeof playerCardLooks.$inferSelect
const looks = playerCardLooks

async function loadLook(tx: Tx, userId: string): Promise<LookRow | null> {
  const [row] = await tx.select().from(looks).where(eq(looks.userId, userId))
  return row ?? null
}

/** Changes with every picture, says nothing about the file. */
const versionOf = (at: Date) => at.getTime().toString(36)

export const ownPhotoPath = (at: Date) => `/v1/me/player-card/photo?v=${versionOf(at)}`
export const publicPhotoPath = (slug: string, at: Date) =>
  `/v1/player-cards/${slug}/photo?v=${versionOf(at)}`

function faceOf(
  row: LookRow | null,
  path: (at: Date) => string,
  forReaders: boolean,
): Omit<CardFace, 'strengths'> {
  const hidden = forReaders && row?.photoState === 'reported'
  return {
    design: row?.design ?? 'home_ground',
    colour:
      row && row.hue !== null && row.depth !== null ? { hue: row.hue, depth: row.depth } : null,
    photo:
      row?.photoKey && row.photoAt && !hidden
        ? {
            path: path(row.photoAt),
            cutout: row.photoCutout,
            position: { x: row.photoX, y: row.photoY, zoom: row.photoZoom },
            width: row.photoWidth!,
            height: row.photoHeight!,
          }
        : null,
  }
}

async function ownFace(tx: Tx, userId: string, rules: PlayerCardRules): Promise<OwnCardFace> {
  const row = await loadLook(tx, userId)
  const [progress] = await tx
    .select()
    .from(playerDesignProgress)
    .where(eq(playerDesignProgress.userId, userId))
  return {
    ...faceOf(row, ownPhotoPath, false),
    strengths: await loadStrengths(tx, userId, rules),
    designs: designProgress(progress?.counts ?? {}, progress?.earned ?? []),
    photoHidden: row?.photoState === 'reported' && row.photoKey !== null,
  }
}

async function requireCard(tx: Tx, userId: string) {
  // Locked: a picture cannot arrive while the card is being deleted.
  const [card] = await tx
    .select({ userId: playerProfiles.userId })
    .from(playerProfiles)
    .where(eq(playerProfiles.userId, userId))
    .for('update')
  if (!card) throw new PlayerCardError('profile_required')
}

/** The caller's own card face, with what each design still needs. */
export async function getOwnCardFace(
  db: Database,
  user: UserContext,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<OwnCardFace> {
  return withUser(db, user, async (tx) => {
    const [card] = await tx
      .select({ userId: playerProfiles.userId })
      .from(playerProfiles)
      .where(eq(playerProfiles.userId, user.userId))
    if (!card) throw new PlayerCardError('profile_required')
    return ownFace(tx, user.userId, rules)
  })
}

/** Design, colour and where the picture lies. A design has to be earned, whatever the client says. */
export async function setCardLook(
  db: Database,
  user: UserContext,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<OwnCardFace> {
  const input = CardLookInput.parse(raw)
  return withUser(db, user, async (tx) => {
    await requireCard(tx, user.userId)
    if (input.design) {
      const [progress] = await tx
        .select()
        .from(playerDesignProgress)
        .where(eq(playerDesignProgress.userId, user.userId))
      const earned = earnedDesigns(progress?.counts ?? {}, progress?.earned)
      if (!earned.includes(input.design)) throw new PlayerCardError('design_not_earned')
    }
    const set = {
      ...(input.design ? { design: input.design } : {}),
      ...(input.colour === undefined
        ? {}
        : { hue: input.colour?.hue ?? null, depth: input.colour?.depth ?? null }),
      ...(input.photoPosition
        ? {
            photoX: input.photoPosition.x,
            photoY: input.photoPosition.y,
            photoZoom: input.photoPosition.zoom,
          }
        : {}),
      updatedAt: now,
    }
    await tx
      .insert(looks)
      .values({ userId: user.userId, ...set })
      .onConflictDoUpdate({ target: looks.userId, set })
    return ownFace(tx, user.userId, rules)
  })
}

/** Notes a picture for deletion from storage, in the transaction that lets go of it. */
export async function letPhotoGo(tx: Tx, key: string | null | undefined, dueAt: Date) {
  if (key) await tx.insert(playerPhotoDeletions).values({ photoKey: key, dueAt })
}

/** Takes the picture of the owner's locked row away. */
async function takePhoto(tx: Tx, userId: string, now: Date): Promise<void> {
  const [row] = await tx
    .select({ key: looks.photoKey })
    .from(looks)
    .where(eq(looks.userId, userId))
    .for('update')
  await letPhotoGo(tx, row?.key, now)
}

/**
 * Deletes the pictures that are due and that no card shows. What cannot be deleted now stays on the
 * list for the next run (the stats job, and every change of a picture).
 */
export async function purgeCardPhotos(
  db: Database,
  storage: Pick<Storage, 'delete'>,
  now: Date = new Date(),
  limit = 100,
): Promise<{ deleted: number; failed: number }> {
  const list = playerPhotoDeletions
  const due = await withPlayerStats(db, (tx) =>
    tx
      .select({ id: list.id, key: list.photoKey, shownBy: looks.userId })
      .from(list)
      .leftJoin(looks, eq(looks.photoKey, list.photoKey))
      .where(lte(list.dueAt, now))
      .orderBy(asc(list.dueAt), asc(list.id))
      .limit(limit),
  )
  const done: string[] = []
  let deleted = 0
  for (const { id, key, shownBy } of due) {
    try {
      if (shownBy === null) {
        await storage.delete(key)
        deleted++
      }
      done.push(id)
    } catch {
      // Stays on the list.
    }
  }
  if (done.length > 0)
    await withPlayerStats(db, (tx) => tx.delete(list).where(inArray(list.id, done)))
  return { deleted, failed: due.length - done.length }
}

/** Replaces the picture with a finished one from the device; the old file is deleted. */
export async function setCardPhoto(
  db: Database,
  storage: Storage,
  user: UserContext,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<OwnCardFace> {
  const input = CardPhotoInput.parse(raw)
  // Asked before any work is spent on the file, and again under the lock below.
  await getOwnCardFace(db, user, rules)
  const file = await prepareCardPhoto(Buffer.from(input.data, 'base64'))
  // On the list first, due later: if this stops half-way, the file does not stay behind.
  await withUser(db, user, (tx) => letPhotoGo(tx, file.key, new Date(now.getTime() + HOUR_MS)))
  await storage.put(file.key, file.bytes, 'image/webp')
  const face = await withUser(db, user, async (tx) => {
    await requireCard(tx, user.userId)
    await takePhoto(tx, user.userId, now)
    const set = {
      photoKey: file.key,
      photoCutout: input.cutout,
      photoX: input.position.x,
      photoY: input.position.y,
      photoZoom: input.position.zoom,
      photoWidth: file.width,
      photoHeight: file.height,
      photoAt: now,
      photoState: 'shown' as const,
      updatedAt: now,
    }
    await tx
      .insert(looks)
      .values({ userId: user.userId, ...set })
      .onConflictDoUpdate({ target: looks.userId, set })
    return ownFace(tx, user.userId, rules)
  })
  await purgeCardPhotos(db, storage, now)
  return face
}

const NO_PHOTO = {
  photoKey: null,
  photoCutout: false,
  photoX: 0.5,
  photoY: 0.5,
  photoZoom: 1,
  photoWidth: null,
  photoHeight: null,
  photoAt: null,
  photoState: 'shown' as const,
}

/** Takes the picture off the card and deletes the file. */
export async function deleteCardPhoto(
  db: Database,
  storage: Pick<Storage, 'delete'>,
  user: UserContext,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<OwnCardFace> {
  const face = await withUser(db, user, async (tx) => {
    await requireCard(tx, user.userId)
    await takePhoto(tx, user.userId, now)
    await tx
      .update(looks)
      .set({ ...NO_PHOTO, updatedAt: now })
      .where(eq(looks.userId, user.userId))
    return ownFace(tx, user.userId, rules)
  })
  await purgeCardPhotos(db, storage, now)
  return face
}

const read = async (storage: Pick<Storage, 'get'>, key: string | null | undefined) => {
  const file = key ? await storage.get(key) : null
  if (!file) throw notFound('Picture')
  return file.bytes
}

/** The caller's own picture (WebP), reported or not. */
export async function getOwnCardPhoto(
  db: Database,
  storage: Pick<Storage, 'get'>,
  user: UserContext,
): Promise<Uint8Array> {
  const row = await withUser(db, user, (tx) => loadLook(tx, user.userId))
  return read(storage, row?.photoKey)
}

/** The look of a public card, in a transaction that holds its slug (`withCardSlug`). */
export async function publicFace(
  tx: Tx,
  userId: string,
  slug: string,
  rules: PlayerCardRules,
): Promise<CardFace> {
  return {
    ...faceOf(await loadLook(tx, userId), (at) => publicPhotoPath(slug, at), true),
    strengths: await loadStrengths(tx, userId, rules),
  }
}

/** The owner and picture of a public card, or "not found" as for any card one may not see. */
async function publicPhoto(db: Database, slug: string) {
  if (!SHARE_SLUG.test(slug)) throw notFound('Player card')
  const row = await withCardSlug(db, slug, async (tx) => {
    const [card] = await tx
      .select({ userId: playerProfiles.userId, visibility: playerProfiles.visibility })
      .from(playerProfiles)
      .where(eq(playerProfiles.shareSlug, slug))
    return card?.visibility === 'public' ? loadLook(tx, card.userId) : null
  })
  if (!row?.photoKey || row.photoState === 'reported') throw notFound('Picture')
  return { userId: row.userId, key: row.photoKey }
}

/** The picture of a public card (WebP); a private card or a reported picture has none. */
export async function getPublicCardPhoto(
  db: Database,
  storage: Pick<Storage, 'get'>,
  slug: string,
): Promise<Uint8Array> {
  return read(storage, (await publicPhoto(db, slug)).key)
}

/**
 * Reports the picture of a public card. It is hidden from readers at once and until an operator has
 * looked at it. A picture that was looked at and kept stays; the report is noted all the same.
 */
export async function reportCardPhoto(
  db: Database,
  user: UserContext,
  slug: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<void> {
  const { reason } = PhotoReportInput.parse(raw)
  const { userId, key } = await publicPhoto(db, slug)
  // The picture was read as any reader reads it; only what follows needs the wider role.
  await withPlayerStats(db, async (tx) => {
    const [row] = await tx
      .select({ key: looks.photoKey, state: looks.photoState })
      .from(looks)
      .where(eq(looks.userId, userId))
      .for('update')
    // Replaced a moment ago: the reported one is on its way out.
    if (row?.key !== key) return
    await tx
      .insert(playerPhotoReports)
      .values({
        ownerUserId: userId,
        photoKey: key,
        reporterUserId: user.userId,
        reason,
        reportedAt: now,
        ...(row.state === 'cleared' ? { status: 'kept' as const, resolvedAt: now } : {}),
      })
      .onConflictDoNothing()
    if (row.state === 'shown')
      await tx
        .update(looks)
        .set({ photoState: 'reported', updatedAt: now })
        .where(eq(looks.userId, userId))
  })
}

export type ReportedPhotoRow = {
  id: string
  displayName: string
  photoKey: string
  reasons: PhotoReportReason[]
  firstReportedAt: string
}

/** Pictures waiting for an operator, the oldest report first. The id is the first report's. */
export async function listReportedPhotos(db: Database, limit = 50): Promise<ReportedPhotoRow[]> {
  const r = playerPhotoReports
  return withPlayerStats(db, async (tx) => {
    const rows = await tx
      .select({
        id: r.id,
        photoKey: r.photoKey,
        reason: r.reason,
        at: r.reportedAt,
        displayName: playerProfiles.displayName,
      })
      .from(r)
      // A picture that was replaced or deleted since needs no decision.
      .innerJoin(looks, and(eq(looks.userId, r.ownerUserId), eq(looks.photoKey, r.photoKey)))
      .innerJoin(playerProfiles, eq(playerProfiles.userId, r.ownerUserId))
      .where(eq(r.status, 'open'))
      .orderBy(asc(r.reportedAt), asc(r.id))
    const byPhoto = new Map<string, ReportedPhotoRow>()
    for (const x of rows) {
      const seen = byPhoto.get(x.photoKey)
      if (seen) {
        if (!seen.reasons.includes(x.reason)) seen.reasons.push(x.reason)
      } else
        byPhoto.set(x.photoKey, {
          id: x.id,
          displayName: x.displayName,
          photoKey: x.photoKey,
          reasons: [x.reason],
          firstReportedAt: x.at.toISOString(),
        })
    }
    return [...byPhoto.values()].slice(0, limit)
  })
}

/** An operator's decision: the picture is shown again for good, or deleted. */
export async function decideReportedPhoto(
  db: Database,
  storage: Pick<Storage, 'delete'>,
  operator: { id: string },
  reportId: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<void> {
  const id = assertId(reportId, 'Report')
  const { decision } = PhotoDecisionInput.parse(raw)
  const r = playerPhotoReports
  await withPlayerStats(db, async (tx) => {
    const [report] = await tx.select().from(r).where(eq(r.id, id))
    if (!report) throw notFound('Report')
    const [row] = await tx
      .select({ key: looks.photoKey })
      .from(looks)
      .where(eq(looks.userId, report.ownerUserId))
      .for('update')
    const closed = await tx
      .update(r)
      .set({
        status: decision === 'keep' ? 'kept' : 'removed',
        resolvedAt: now,
        resolverId: operator.id,
      })
      .where(and(eq(r.photoKey, report.photoKey), eq(r.status, 'open')))
      .returning({ id: r.id })
    if (closed.length === 0) throw new PlayerCardError('report_not_open')
    if (row?.key !== report.photoKey) return
    if (decision === 'remove') await letPhotoGo(tx, row.key, now)
    await tx
      .update(looks)
      .set(
        decision === 'keep'
          ? { photoState: 'cleared', updatedAt: now }
          : { ...NO_PHOTO, updatedAt: now },
      )
      .where(eq(looks.userId, report.ownerUserId))
  })
  if (decision === 'remove') await purgeCardPhotos(db, storage, now)
}

/** Erasure: the look, the reports about its pictures, and the picture itself (from storage soon). */
export async function forgetLook(tx: Tx, userId: string, now: Date): Promise<void> {
  const row = await loadLook(tx, userId)
  await letPhotoGo(tx, row?.photoKey, now)
  await tx.delete(playerPhotoReports).where(eq(playerPhotoReports.ownerUserId, userId))
  await tx.delete(looks).where(eq(looks.userId, userId))
  await tx.delete(playerDesignProgress).where(eq(playerDesignProgress.userId, userId))
}

/** The look, its picture and the reports about it, for the person it belongs to. */
export async function exportLook(
  tx: Tx,
  storage: Pick<Storage, 'get'> | null,
  userId: string,
): Promise<PlayerDataExport['look']> {
  const row = await loadLook(tx, userId)
  const [progress] = await tx
    .select()
    .from(playerDesignProgress)
    .where(eq(playerDesignProgress.userId, userId))
  const reports = await tx
    .select({ reason: playerPhotoReports.reason, at: playerPhotoReports.reportedAt })
    .from(playerPhotoReports)
    .where(eq(playerPhotoReports.ownerUserId, userId))
    .orderBy(asc(playerPhotoReports.reportedAt))
  const { design, colour, photo } = faceOf(row, ownPhotoPath, false)
  const file = row?.photoKey && storage ? await storage.get(row.photoKey) : null
  return {
    design,
    colour,
    designsEarned: earnedDesigns(progress?.counts ?? {}, progress?.earned),
    photo: photo && {
      data: file ? Buffer.from(file.bytes).toString('base64') : null,
      cutout: photo.cutout,
      position: photo.position,
    },
    photoReports: reports.map((r) => ({ reason: r.reason, reportedAt: r.at.toISOString() })),
  }
}
