export * from './domain'
export * from './security/vote-crypto'
export * from './repositories'
export * from './account'
export * from './matches/payments'
export * from './matches/repository'
export * from './matches/sweeper'
// Sports are global reference data, not club-scoped (ADR 0052).
export { listSports } from './matches/repository/sports'
// Disputed results: operator side (ADR 0041); the clubs' side is in matches/repository.
export {
  decideResultDispute,
  getResultDisputeForOperator,
  listResultDisputes,
  summarizeCheckins,
  type OperatorRef,
  type ResultDisputeOperatorDto,
  type ResultDisputeSummaryDto,
  type SideCheckinEvidenceDto,
} from './matches/repository/result-disputes'
export {
  DEFAULT_RESULT_DISPUTE_CONFIG,
  ResultDisputeConfig,
  foldResultDispute,
  decideDispute,
  type ResultDisputeState,
} from './matches/domain/result-dispute'
export * from './matches/venue-sink'
export { withClub, withUser, type Database, type Tx } from './db/client'
export {
  connectPostgres,
  createDatabase,
  openSingleConnection,
  type CreateDatabaseOptions,
} from './db/postgres'
export * from './db/portability'
export * as schema from './db/schema'
export * from './storage'
export * from './blobs'
export * from './venue-truth'
export * from './crawl-verification'
export * from './discovery'
export * from './areas'
export * from './routing'
export * from './meeting-point'
export * from './played-wards'
export * as areasSchema from './db/areas-schema'
export * as externalGamesSchema from './db/external-games-schema'
export * as discoverySchema from './db/schema-discovery'
export * from './venue-verification'
export * as venueVerificationSchema from './db/venue-verification-schema'
// Same constant in both pure domains (matches and venue truth); one name at the root.
export { DAY_MS } from './domain'
export * as venueSchema from './db/venue-schema'
export * from './notifications'
export * from './sms'
export * from './ops'
export * from './crawl-retention'
export * as opsSchema from './db/schema-ops'
export * from './inquiry-agent'
export * as inquiryAgentSchema from './db/inquiry-agent-schema'
export * from './social'
export * as socialSchema from './db/social-schema'
export * from './crawl-coverage'
export * from './venue-resolution'
export * as venueResolutionSchema from './db/venue-resolution-schema'
export * from './player-card'
export * as playerCardSchema from './db/player-card-schema'
export * from './player-preferences'
export * as playerPreferencesSchema from './db/player-preferences-schema'
export * from './player-sports'
export * as playerStrengthsSchema from './db/player-strengths-schema'
export * as playerSportsSchema from './db/player-sports-schema'
export * as venueClosureSchema from './db/venue-closure-schema'
export * from './phone-verification'
export * from './seo'
export * as seoSchema from './db/seo-schema'
export * as opsPortalSchema from './db/ops-portal-schema'
export * from './config-store'
export * from './ops-portal'
export * as crawlVerificationSchema from './db/crawl-verification-schema'
export * from './games'
export * from './external-games'
export * from './host-reliability'
export * from './schedule'
export * as gamesSchema from './db/games-schema'
