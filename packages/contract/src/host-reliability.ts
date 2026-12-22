import { z } from 'zod'

/*
 * How dependable a host is (ADR 0057): the club behind a match post, or the person organising
 * a game. A fact counted from finished matches and games, not an opinion: it is separate from
 * fair play (ADR 0023) and from the player card (ADR 0039).
 */

/** Below this many hosted matches or games a host is `new`: no rate is shown. */
export const HOST_RELIABILITY_MIN_HOSTED = 3

/**
 * - new: fewer than HOST_RELIABILITY_MIN_HOSTED hosted so far.
 * - never_cancelled: every hosted match or game went ahead.
 * - rate: the share that went ahead, rounded down (so never 100).
 *
 * `hosted` counts matches another club had accepted and games another player had a place in,
 * once they are over or cancelled by the host.
 */
export const HostReliability = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new') }),
  z.object({ kind: z.literal('never_cancelled'), hosted: z.number().int().positive() }),
  z.object({
    kind: z.literal('rate'),
    percent: z.number().int().min(0).max(99),
    hosted: z.number().int().positive(),
  }),
])
export type HostReliability = z.infer<typeof HostReliability>
