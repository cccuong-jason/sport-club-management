/*
 * Repository functions of the player card (ADR 0039). Every export that takes a club or user
 * context has a case in test/player-card-isolation.int.test.ts.
 */
export {
  acceptConductReport,
  fileConductReport,
  listConductReports,
  operatorResolveConductReport,
} from './conduct'
export { runPlayerStatsRefresh, type PlayerStatsRefreshResult } from './job'
export { deletePlayerProfile, exportPlayerData } from './privacy'
export {
  getOwnPlayerCard,
  getPublicPlayerCard,
  setCardVisibility,
  upsertPlayerProfile,
} from './profiles'
export { getMatchPlayerRatings, ratePlayer } from './ratings'
export {
  answerOpponentRoster,
  autoConfirmRosters,
  findDueRosters,
  getMatchRosters,
  submitMatchRoster,
  type RosterSweepItem,
} from './rosters'
export {
  drainPlayerStatsQueue,
  rebuildPlayerStats,
  type DrainResult,
  type RebuildResult,
} from './stats'
