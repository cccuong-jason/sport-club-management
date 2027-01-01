import { z } from 'zod'

/*
 * The one switch of games from other sites (ADR 0074), as the config-store module
 * `external_games` (ADR 0044). Off: the worker reads no site and the API shows no game.
 */

export const ExternalGamesConfigSchema = z.strictObject({ enabled: z.boolean() })
export type ExternalGamesConfig = z.infer<typeof ExternalGamesConfigSchema>

export const DEFAULT_EXTERNAL_GAMES_CONFIG: ExternalGamesConfig = { enabled: false }

/**
 * A game is shown for this long after its source last said it is open. The job runs every 30
 * minutes, so two runs may fail before games disappear.
 */
export const EXTERNAL_GAME_MAX_AGE_MINUTES = 90
