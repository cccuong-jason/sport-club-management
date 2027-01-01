export * from './domain'
export {
  DEFAULT_EXTERNAL_GAMES_CONFIG,
  EXTERNAL_GAME_MAX_AGE_MINUTES,
  ExternalGamesConfigSchema,
  type ExternalGamesConfig,
} from './config'
export { externalGamesEnabled, setExternalGamesEnabled } from './switch'
export {
  deleteEndedExternalGames,
  knownExternalGames,
  listExternalGames,
  matchExternalGameVenues,
  saveExternalGames,
  type PlacedExternalGame,
} from './repository'
export { EXTERNAL_GAME_TABLES } from '../db/external-games-schema'
