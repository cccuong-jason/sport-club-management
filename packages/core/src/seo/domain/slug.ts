import { shortHash, slugify } from '../../venue-truth/domain/normalize'
import type { SeoPageRules } from './config'

/*
 * Venue and area slugs (ADR 0043). Pure: allocation against the database is in
 * repository/slugs.ts, which tries these candidates in order.
 */

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
export const SLUG_MAX_LENGTH = 120
/** Numbered fallbacks after the hash suffix; far more than a real clash needs. */
const NUMBERED_CANDIDATES = 50

export const isSlug = (s: string, max = SLUG_MAX_LENGTH) =>
  s.length > 0 && s.length <= max && SLUG_RE.test(s)

/** Six hex characters of a stable hash: venue ids and source references. */
export const hash6 = (s: string) => shortHash(s).slice(0, 6)

/** The slug base of a real name: accent-folded, `[a-z0-9-]`, at most `maxLength` characters. */
export function nameSlugBase(name: string, maxLength: number): string {
  return slugify(name, maxLength)
}

/** The slug base of a generated label (ADR 0040): never a bare place name. */
export function labelSlugBase(place: string, refKeyHash: string): string {
  return `${slugify(`pitch ${place}`, 52)}-${refKeyHash}`
}

/**
 * Slugs to try for a base, in order: the base, the base with the venue's hash, then numbered.
 * A generated base already carries a hash, so it goes straight to numbers. Each candidate is
 * a valid slug of at most 120 characters.
 */
export function slugCandidates(base: string, venueId: string, generated = false): string[] {
  const clean = isSlug(base, 100) ? base : slugify(base, 100)
  const out = [clean]
  if (!generated) out.push(`${clean}-${hash6(venueId)}`)
  for (let n = 2; n <= NUMBERED_CANDIDATES + 1; n++) out.push(`${clean}-${n}`)
  return out
}

/**
 * Is `slug` the base or one of its suffixed forms (`-<hash6>` or `-<n>`)? Then a rename to
 * that base keeps the slug. `san-a-2` has base `san-a`; `san-ab` does not.
 */
export function slugHasBase(slug: string, base: string): boolean {
  if (slug === base) return true
  if (!slug.startsWith(`${base}-`)) return false
  return /^([0-9a-f]{6}|\d{1,3})$/.test(slug.slice(base.length + 1))
}

export type SlugPlanInput = {
  currentSlug: string
  /** When the venue took its current slug. */
  currentSince: Date
  /** Naming before this recompute (the slug was made from it). */
  previousNameSource: 'observed' | 'generated'
  /** Naming after this recompute. */
  name: string
  nameSource: 'observed' | 'generated'
  now: Date
}

export type SlugPlan =
  | { change: false; reason: 'generated' | 'same_base' | 'cooldown' }
  | { change: true; base: string; reason: 'named' | 'renamed' }

const DAY = 86_400_000

/**
 * Whether a recompute should give the venue a new slug, and its base:
 * - a generated label never replaces a slug (a label is not better than a name);
 * - a slug that already has the new name's base stays;
 * - a venue that just got its first real name gets its slug at once;
 * - a renamed venue waits until its current slug is `renameCooldownDays` old.
 */
export function planSlugChange(i: SlugPlanInput, rules: SeoPageRules): SlugPlan {
  if (i.nameSource === 'generated' || !i.name.trim()) return { change: false, reason: 'generated' }
  const base = nameSlugBase(i.name, rules.slug.nameMaxLength)
  if (slugHasBase(i.currentSlug, base)) return { change: false, reason: 'same_base' }
  if (i.previousNameSource === 'generated') return { change: true, base, reason: 'named' }
  const age = i.now.getTime() - i.currentSince.getTime()
  if (age < rules.slug.renameCooldownDays * DAY) return { change: false, reason: 'cooldown' }
  return { change: true, base, reason: 'renamed' }
}

/** A ward's slug: its folded name. Null when nothing slug-worthy is left. */
export function wardSlugOf(name: string): string | null {
  const s = slugify(name, 80)
  return s === 'venue' && !/venue/i.test(name) ? null : s
}
