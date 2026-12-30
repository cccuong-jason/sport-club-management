import { z } from 'zod'
import { SportStrengths } from './player-strengths'

/*
 * How a player card looks (ADR 0074): one of six designs earned by playing, a colour of the player's
 * own, and a picture. The colour is a hue and a depth and nothing else, so it can never carry CSS;
 * whatever is picked, the card works out colours that can be read.
 */

const IsoInstant = z.iso.datetime({ offset: true })

/** In the order they are shown; the ids are message keys. */
export const CARD_DESIGNS = [
  'home_ground',
  'floodlights',
  'afternoon_sun',
  'rainy_season',
  'around_town',
  'hundred',
] as const
export const CardDesign = z.enum(CARD_DESIGNS)
export type CardDesign = z.infer<typeof CardDesign>

export const CARD_DEPTH = { min: 26, max: 88 } as const

export const CardColour = z
  .object({
    /** Degrees on the OKLCH wheel. */
    hue: z.number().int().min(0).max(359),
    /** OKLCH lightness in percent: low is deep, high is light. */
    depth: z.number().int().min(CARD_DEPTH.min).max(CARD_DEPTH.max),
  })
  .strict()
export type CardColour = z.infer<typeof CardColour>

const share = z.number().min(0).max(1)

/**
 * Where the picture lies in the card's frame. `zoom` 1 just fills it, and `x` and `y` say how much of
 * what sticks out lies to the left and above. So no value leaves a gap.
 */
export const PhotoPosition = z
  .object({ x: share, y: share, zoom: z.number().min(1).max(6) })
  .strict()
export type PhotoPosition = z.infer<typeof PhotoPosition>

export const CardLookInput = z
  .object({
    design: CardDesign.optional(),
    /** Null goes back to the design's own colour. */
    colour: CardColour.nullable().optional(),
    photoPosition: PhotoPosition.optional(),
  })
  .strict()
export type CardLookInput = z.input<typeof CardLookInput>

export const CARD_PHOTO_MAX_BYTES = 2 * 1024 * 1024

/**
 * The finished picture, already cropped on the device: JPEG, PNG or WebP as base64. The server decodes
 * it and writes a new file, so nothing but the pixels is kept.
 */
export const CardPhotoInput = z
  .object({
    data: z
      .string()
      .min(1)
      .max(Math.ceil(CARD_PHOTO_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Must be base64'),
    /** The background was taken away: the card draws its own behind the player. */
    cutout: z.boolean(),
    position: PhotoPosition.default({ x: 0.5, y: 0.5, zoom: 1 }),
  })
  .strict()
export type CardPhotoInput = z.input<typeof CardPhotoInput>

export const CardPhotoView = z.object({
  /** Path on the API; changes with every new picture. */
  path: z.string(),
  cutout: z.boolean(),
  position: PhotoPosition,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})
export type CardPhotoView = z.infer<typeof CardPhotoView>

/** What a card shows apart from the name: the same for its owner and for a reader. */
export const CardFace = z.object({
  design: CardDesign,
  colour: CardColour.nullable(),
  /** Null without one, and for readers while a report about it is open. */
  photo: CardPhotoView.nullable(),
  /** Sports with numbers; a sport that is not here shows a question mark. */
  strengths: z.array(SportStrengths),
})
export type CardFace = z.infer<typeof CardFace>

export const CardDesignProgress = z.object({
  id: CardDesign,
  earned: z.boolean(),
  /** What counts towards it so far, never above `need`. */
  have: z.number().int().nonnegative(),
  need: z.number().int().nonnegative(),
})
export type CardDesignProgress = z.infer<typeof CardDesignProgress>

export const OwnCardFace = CardFace.extend({
  designs: z.array(CardDesignProgress).length(CARD_DESIGNS.length),
  /** Somebody reported the picture: readers do not see it until it has been looked at. */
  photoHidden: z.boolean(),
})
export type OwnCardFace = z.infer<typeof OwnCardFace>

export const PHOTO_REPORT_REASONS = [
  'not_the_player',
  'offensive',
  'against_my_will',
  'other',
] as const
export const PhotoReportReason = z.enum(PHOTO_REPORT_REASONS)
export type PhotoReportReason = z.infer<typeof PhotoReportReason>
export const PhotoReportInput = z.object({ reason: PhotoReportReason }).strict()
export type PhotoReportInput = z.input<typeof PhotoReportInput>

/** One picture with open reports, for the operator. No reporter and no account id. */
export const ReportedPhoto = z.object({
  id: z.uuid(),
  displayName: z.string(),
  /** The picture itself, base64 WebP: a hidden one has no address. */
  picture: z.string().nullable(),
  reasons: z.array(PhotoReportReason).min(1),
  firstReportedAt: IsoInstant,
})
export type ReportedPhoto = z.infer<typeof ReportedPhoto>
export const ReportedPhotoList = z.object({ items: z.array(ReportedPhoto) })

/** keep: shown again, and reports about this picture no longer hide it. remove: deleted. */
export const PhotoDecisionInput = z.object({ decision: z.enum(['keep', 'remove']) }).strict()
export type PhotoDecisionInput = z.input<typeof PhotoDecisionInput>
