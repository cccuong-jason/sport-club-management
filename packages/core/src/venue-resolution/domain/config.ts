/*
 * The venue matcher's numbers (ADR 0037). Every contribution is in log-odds, so a pair's
 * score is readable as a sum ("name +3.6, phone +4.5, 40 m +2, prior -4 = 6.1") and its
 * probability is the logistic of the sum. The values were set by hand from the patterns in
 * the evaluation set (test/fixtures/venue-match-eval.json) and checked against it in CI;
 * operator decisions are stored as labels so they can be recalibrated.
 */

/** Distance bands for two precise pins: up to `maxM` metres adds `logOdds`. */
export type DistanceStep = { maxM: number; logOdds: number }

export type MatcherConfig = {
  /**
   * Bumped whenever a number below or the words of config/venue-name-matching.vi.json change;
   * stored with every scored pair and label.
   */
  version: string
  /** Prior log-odds that two venues in one block are the same. */
  bias: number
  name: {
    /** Similarity that neither helps nor hurts. */
    pivot: number
    /** Log-odds per unit of similarity above (or below) the pivot. */
    scale: number
    /** Floor of the name contribution (very different names). */
    floor: number
    /**
     * Floor when the pair shares a number and two precise pins are within `phoneNearbyM`:
     * one source names the pitch after its owner, another after its brand, so different
     * names prove little there.
     */
    floorWithPhoneNearby: number
    phoneNearbyM: number
    /** Equal distinctive names. */
    exactBonus: number
    /** One distinctive name contains every token of the other ("Hoang Long" in "Hoang Long Arena"). */
    containedBonus: number
    /** Names with different numbers (A1 vs A2): sibling pitches. */
    numberConflict: number
    /**
     * Similarity from which a distinctive name lets a coarse pin within reach count for the
     * pair (ADR 0048); below it, or for a generic or numbered-apart name, it never does.
     */
    coarseStrong: number
  }
  phone: { shared: number; differ: number }
  website: { shared: number; differ: number }
  /** Both pins precise. Steps are checked in order; the last should be open-ended. */
  distance: DistanceStep[]
  /**
   * One pin coarse (a ward-level geocode): only distance beyond both radii counts. Positive
   * steps count only with a strong distinctive name or a shared number or website (ADR 0048).
   */
  coarseDistance: DistanceStep[]
  pitchTypes: { disjoint: number; equal: number }
  ward: { same: number; different: number }
  /**
   * Same house number, street and province, for a pair without two pins and with a strong
   * distinctive name (`name.coarseStrong`); the ward then says nothing (ADR 0089).
   */
  sameStreetAddress: number
  /** Both listed separately by one directory or website. */
  sameSourceFamily: number
  /** Both state pitch counts of 2 or more (ADR 0048). */
  pitchCount: { same: number; different: number }
  bands: {
    /** Score at or above which a pair merges without a human (unless vetoed). */
    autoMerge: number
    /** Score at or above which a pair goes to the review queue. */
    review: number
    /**
     * At ingest: a candidate this likely to be a known venue is held in a resolution review
     * (ADR 0017) instead of becoming a venue. Below it the venue is created and the dedupe job
     * queues the pair, so a doubtful candidate stays visible.
     */
    ingestHold: number
  }
  vetoes: {
    /** Precise pins further apart than this never merge automatically. */
    maxAutoMergeDistanceM: number
    /**
     * A pair without two pins merges automatically only on a shared number or website, never
     * on names alone (ADR 0048).
     */
    requireGeographyOrContact: boolean
    /** Names of different sports need pins this close, a shared door or a contact (ADR 0089). */
    differentSportsMaxM: number
  }
  blocking: {
    /** Geohash precision of the cell blocks (6: about 1.2 x 0.6 km). */
    cellPrecision: number
    /** Coarse pins (geocoded to a ward) use bigger cells (5: about 4.9 km). */
    coarseCellPrecision: number
    /** A phone shared by more venues than this is a call centre: no block. */
    maxPhoneBlock: number
    /** A name token on more venues than this is too common to block on. */
    maxNameBlock: number
    /** Name-token pairs with precise pins further apart than this are not scored. */
    nameBlockMaxDistanceM: number
  }
}

export const DEFAULT_MATCHER_CONFIG: MatcherConfig = {
  version: 'er-v4',
  bias: -4,
  name: {
    pivot: 0.35,
    scale: 8,
    floor: -3,
    floorWithPhoneNearby: 0,
    phoneNearbyM: 150,
    exactBonus: 1,
    containedBonus: 1,
    numberConflict: -5,
    coarseStrong: 0.85,
  },
  phone: { shared: 4.5, differ: -1.5 },
  website: { shared: 3, differ: -1 },
  distance: [
    { maxM: 30, logOdds: 3 },
    { maxM: 80, logOdds: 2 },
    { maxM: 150, logOdds: 1 },
    { maxM: 400, logOdds: 0 },
    { maxM: 1000, logOdds: -2 },
    { maxM: 3000, logOdds: -4 },
    { maxM: Number.POSITIVE_INFINITY, logOdds: -9 },
  ],
  coarseDistance: [
    { maxM: 0, logOdds: 1.5 },
    { maxM: 1000, logOdds: -1 },
    { maxM: 3000, logOdds: -3 },
    { maxM: Number.POSITIVE_INFINITY, logOdds: -6 },
  ],
  pitchTypes: { disjoint: -1.5, equal: 0.5 },
  ward: { same: 1, different: -2 },
  sameStreetAddress: 2.5,
  sameSourceFamily: -2,
  pitchCount: { same: 1, different: -1 },
  bands: { autoMerge: 4, review: -1.5, ingestHold: 1 },
  vetoes: { maxAutoMergeDistanceM: 400, requireGeographyOrContact: true, differentSportsMaxM: 15 },
  blocking: {
    cellPrecision: 6,
    coarseCellPrecision: 5,
    maxPhoneBlock: 30,
    maxNameBlock: 60,
    nameBlockMaxDistanceM: 5000,
  },
}
