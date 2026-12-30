import {
  CardVisibilityInput,
  PLAYER_CARD_TERMS_VERSION,
  PlayerProfileInput,
  type OwnPlayerCard,
  type PlayerProfileView,
  type PublicPlayerCard,
} from '@scm/contract'
import { and, eq } from 'drizzle-orm'
import { withUser, type Database, type Tx } from '../../db/client'
import {
  playerAttributeStats,
  playerConsentEvents,
  playerDirectory,
  playerProfiles,
  playerReputations,
  playerSkillRatings,
} from '../../db/player-card-schema'
import { playerSportPositions } from '../../db/player-sports-schema'
import type { UserContext } from '../../domain/context'
import { notFound } from '../../repositories/guards'
import { isUniqueViolation } from '../../matches/repository/tx'
import {
  buildOwnCard,
  buildPublicCard,
  profileView,
  type AttributeRow,
  type ProfileRow,
  type ReputationRow,
  type SkillRow,
} from '../domain/card'
import { PlayerCardError } from '../domain/errors'
import { PLAYER_CARD_RULES, type PlayerCardRules } from '../domain/rules'
import { newShareSlug, SHARE_SLUG } from '../domain/slug'
import { noCardImageRenderer, type PlayerCardImageRenderer } from '../renderer'
import { writeSportPositions } from '../../player-sports/repository'
import { publicFace } from './looks'
import { enqueueStats } from './stats'
import { withCardSlug } from './tx'

/*
 * The player's own profile and card (user-owned rows, RLS: app.user_id), and the public card
 * by slug (RLS: app.card_slug, public rows only).
 */

async function loadProfile(tx: Tx, userId: string, lock = false): Promise<ProfileRow | null> {
  const q = tx.select().from(playerProfiles).where(eq(playerProfiles.userId, userId))
  const [row] = lock ? await q.for('update') : await q
  return row ?? null
}

async function loadCardRows(tx: Tx, userId: string) {
  const [reputation] = await tx
    .select()
    .from(playerReputations)
    .where(eq(playerReputations.userId, userId))
  const [skill] = await tx
    .select()
    .from(playerSkillRatings)
    .where(eq(playerSkillRatings.userId, userId))
  const attributes = await tx
    .select()
    .from(playerAttributeStats)
    .where(eq(playerAttributeStats.userId, userId))
  return {
    reputation: (reputation ?? null) as ReputationRow | null,
    skill: (skill ?? null) as SkillRow | null,
    attributes: attributes as AttributeRow[],
  }
}

async function savedFootball(tx: Tx, userId: string): Promise<string[] | null> {
  const t = playerSportPositions
  const [row] = await tx
    .select({ positions: t.positions })
    .from(t)
    .where(and(eq(t.userId, userId), eq(t.sport, 'football')))
  return row?.positions ?? null
}

/** The caller's card with every number (visible to them only). */
export async function getOwnPlayerCard(
  db: Database,
  user: UserContext,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<OwnPlayerCard> {
  return withUser(db, user, async (tx) => {
    const profile = await loadProfile(tx, user.userId)
    if (!profile) throw new PlayerCardError('profile_required')
    const rows = await loadCardRows(tx, user.userId)
    return buildOwnCard(profile, rows.reputation, rows.skill, rows.attributes, rules)
  })
}

/**
 * Creates or updates the caller's profile. The current card terms must be accepted (consent,
 * Decree 13); a grant is logged when the card is created or the accepted version changes.
 * The reputation projection is queued (built from facts that may predate the card).
 */
export async function upsertPlayerProfile(
  db: Database,
  user: UserContext,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<OwnPlayerCard> {
  const input = PlayerProfileInput.parse(raw)
  if (input.acceptedTermsVersion !== PLAYER_CARD_TERMS_VERSION)
    throw new PlayerCardError('consent_required')
  return withUser(db, user, async (tx) => {
    const existing = await loadProfile(tx, user.userId, true)
    const fields = {
      displayName: input.displayName,
      preferredFoot: input.preferredFoot,
      homeProvince: input.homeProvince,
    }
    const newConsent = !existing || existing.termsVersion !== input.acceptedTermsVersion
    if (!existing) {
      await tx.insert(playerProfiles).values({
        userId: user.userId,
        ...fields,
        positions: [],
        termsVersion: input.acceptedTermsVersion,
        consentedAt: now,
        createdAt: now,
      })
    } else {
      await tx
        .update(playerProfiles)
        .set({
          ...fields,
          ...(newConsent ? { termsVersion: input.acceptedTermsVersion, consentedAt: now } : {}),
          updatedAt: now,
        })
        .where(eq(playerProfiles.userId, user.userId))
    }
    // Football's position has one home (ADR 0070); a new card takes over what is there.
    const football = input.positions ?? (existing ? null : await savedFootball(tx, user.userId))
    if (football) await writeSportPositions(tx, user.userId, 'football', football, now)
    if (newConsent) {
      await tx.insert(playerConsentEvents).values({
        userId: user.userId,
        purpose: 'player_card',
        action: 'granted',
        termsVersion: input.acceptedTermsVersion,
        at: now,
      })
    }
    await tx
      .insert(playerDirectory)
      .values({ userId: user.userId, displayName: input.displayName, updatedAt: now })
      .onConflictDoUpdate({
        target: playerDirectory.userId,
        set: { displayName: input.displayName, updatedAt: now },
      })
    if (!existing) await enqueueStats(tx, 'player', [user.userId])
    const profile = (await loadProfile(tx, user.userId))!
    const rows = await loadCardRows(tx, user.userId)
    return buildOwnCard(profile, rows.reputation, rows.skill, rows.attributes, rules)
  })
}

/**
 * Hides the card, or publishes it. Publishing keeps an existing slug unless `rotateSlug`;
 * hiding keeps the slug stored but the public read answers "not found" at once.
 */
export async function setCardVisibility(
  db: Database,
  user: UserContext,
  raw: unknown,
  now: Date = new Date(),
  random?: (n: number) => Uint8Array,
): Promise<PlayerProfileView> {
  const input = CardVisibilityInput.parse(raw)
  for (let attempt = 0; ; attempt++) {
    try {
      return await withUser(db, user, async (tx) => {
        const profile = await loadProfile(tx, user.userId, true)
        if (!profile) throw new PlayerCardError('profile_required')
        const needSlug = input.visibility === 'public' && (!profile.shareSlug || input.rotateSlug)
        const shareSlug = needSlug ? newShareSlug(random) : profile.shareSlug
        const [row] = await tx
          .update(playerProfiles)
          .set({ visibility: input.visibility, shareSlug, updatedAt: now })
          .where(eq(playerProfiles.userId, user.userId))
          .returning()
        return profileView(row!)
      })
    } catch (e) {
      // 64 random bits: a collision is astronomically rare, but retried.
      if (attempt < 3 && isUniqueViolation(e, 'player_profiles_share_slug_unique')) continue
      throw e
    }
  }
}

/** A public card by its slug (no sign-in). Unknown, malformed or private: "not found". */
export async function getPublicPlayerCard(
  db: Database,
  slug: string,
  now: Date = new Date(),
  renderer: PlayerCardImageRenderer = noCardImageRenderer,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<PublicPlayerCard> {
  if (!SHARE_SLUG.test(slug)) throw notFound('Player card')
  return withCardSlug(db, slug, async (tx) => {
    const [profile] = await tx
      .select()
      .from(playerProfiles)
      .where(eq(playerProfiles.shareSlug, slug))
    if (!profile || profile.visibility !== 'public') throw notFound('Player card')
    const rows = await loadCardRows(tx, profile.userId)
    const imageUrl = renderer.imageUrl({ slug, generatedAt: now.toISOString() })
    const card = buildPublicCard(
      profile,
      rows.reputation,
      rows.skill,
      rows.attributes,
      now,
      imageUrl,
      rules,
    )
    return { ...card, face: await publicFace(tx, profile.userId, slug, rules) }
  })
}
