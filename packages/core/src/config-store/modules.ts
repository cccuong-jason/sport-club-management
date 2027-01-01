import {
  CrawlRetentionConfigSchema,
  DEFAULT_CRAWL_RETENTION,
} from '../crawl-retention/config-schema'
import {
  CrawlVerificationConfig,
  DEFAULT_CRAWL_VERIFICATION_CONFIG,
} from '../crawl-verification/domain/config'
import { CrawlPolitenessSchema, DEFAULT_CRAWL_POLITENESS } from '../crawler/politeness'
import { DEFAULT_DISCOVERY_CONFIG, DiscoveryConfigSchema } from '../discovery/domain/config-schema'
import {
  DEFAULT_RESULT_DISPUTE_CONFIG,
  ResultDisputeConfig,
} from '../matches/domain/result-dispute'
import { DEFAULT_SCHEDULER_CONFIG, SchedulerConfigSchema } from '../ops/domain/scheduler-config'
import { DEFAULT_EXTERNAL_GAMES_CONFIG, ExternalGamesConfigSchema } from '../external-games/config'
import { SEO_PAGE_RULES, SeoPageRulesSchema } from '../seo/domain/config'
import {
  DEFAULT_PHONE_VERIFICATION_CONFIG,
  PhoneVerificationConfig,
} from '../phone-verification/domain'
import {
  PLAYER_CARD_RULES_JSON,
  PlayerCardRulesSchema,
  playerCardRulesFromJson,
} from '../player-card/domain/rules-schema'
import {
  DEFAULT_MATCHER_CONFIG_JSON,
  MatcherConfigSchema,
  matcherConfigFromJson,
} from '../venue-resolution/domain/config-schema'
import {
  ClosureConfigSchema,
  DEFAULT_CLOSURE_CONFIG,
  DEFAULT_VENUE_TRUTH_TUNABLES,
  VenueTruthTunablesSchema,
} from '../venue-truth/domain/config-schema'
import { createConfigRegistry, type ConfigModuleDefinition } from './domain/registry'

/*
 * Every module registered in the config store (ADR 0044). Schemas and defaults live next to
 * their modules; this file only lists them. Another task's module plugs in with one entry.
 */

const module = <T, R = T>(def: ConfigModuleDefinition<T, R>) => def

export const CONFIG_MODULES = {
  venue_truth: module({
    id: 'venue_truth',
    schema: VenueTruthTunablesSchema,
    defaults: DEFAULT_VENUE_TRUTH_TUNABLES,
    liveConsumers: ['venue_truth_recompute'],
  }),
  venue_closure: module({
    id: 'venue_closure',
    schema: ClosureConfigSchema,
    defaults: DEFAULT_CLOSURE_CONFIG,
    liveConsumers: ['venue_truth_recompute'],
  }),
  discovery: module({
    id: 'discovery',
    schema: DiscoveryConfigSchema,
    defaults: DEFAULT_DISCOVERY_CONFIG,
    liveConsumers: ['discovery_refresh'],
  }),
  crawl_politeness: module({
    id: 'crawl_politeness',
    schema: CrawlPolitenessSchema,
    defaults: DEFAULT_CRAWL_POLITENESS,
    liveConsumers: ['crawl_http', 'crawl_pipeline'],
  }),
  crawl_retention: module({
    id: 'crawl_retention',
    schema: CrawlRetentionConfigSchema,
    defaults: DEFAULT_CRAWL_RETENTION,
    liveConsumers: ['crawl_retention'],
    envOverrides: [
      'CRAWL_RETENTION_SNAPSHOT_DAYS',
      'CRAWL_RETENTION_JOB_KEY_DAYS',
      'CRAWL_RETENTION_BLOB_GRACE_HOURS',
    ],
  }),
  entity_resolution: module({
    id: 'entity_resolution',
    schema: MatcherConfigSchema,
    defaults: DEFAULT_MATCHER_CONFIG_JSON,
    toRuntime: matcherConfigFromJson,
    liveConsumers: ['venue_dedupe'],
  }),
  result_disputes: module({
    id: 'result_disputes',
    schema: ResultDisputeConfig,
    defaults: DEFAULT_RESULT_DISPUTE_CONFIG,
    liveConsumers: ['api_result_disputes'],
  }),
  // The API reads it per request: tunables, shared budgets and the deposit rule (env
  // REQUIRE_VERIFIED_PHONE, when set, wins for that one flag).
  phone_verification: module({
    id: 'phone_verification',
    schema: PhoneVerificationConfig,
    defaults: DEFAULT_PHONE_VERIFICATION_CONFIG,
    liveConsumers: ['api_phone_verification', 'api_match_deposits'],
    envOverrides: ['REQUIRE_VERIFIED_PHONE'],
  }),
  // Crawl-only verification (ADR 0045): the LLM judge and per-source accuracy. Read at each
  // job run; the LLM_JUDGE_* variables, when set, win for the judge's budgets.
  crawl_verification: module({
    id: 'crawl_verification',
    schema: CrawlVerificationConfig,
    defaults: DEFAULT_CRAWL_VERIFICATION_CONFIG,
    liveConsumers: ['crawl_verification_judge', 'source_accuracy_refresh'],
    envOverrides: [
      'LLM_JUDGE_DAILY_TOKENS',
      'LLM_JUDGE_DAILY_COST_MICROS',
      'LLM_JUDGE_MAX_VENUES_PER_RUN',
    ],
  }),
  player_card: module({
    id: 'player_card',
    schema: PlayerCardRulesSchema,
    defaults: PLAYER_CARD_RULES_JSON,
    toRuntime: playerCardRulesFromJson,
    liveConsumers: ['api_player_card', 'web_player_card', 'player_stats_refresh'],
  }),
  // SEO page rules (ADR 0043), registered by ADR 0046 so they are versioned and visible; slugs,
  // pages and sitemaps still use the code's defaults (wiring them is a separate change).
  seo_pages: module({
    id: 'seo_pages',
    schema: SeoPageRulesSchema,
    defaults: SEO_PAGE_RULES,
    liveConsumers: [],
  }),
  // Games from other sites (ADR 0074): one switch for reading and showing them.
  external_games: module({
    id: 'external_games',
    schema: ExternalGamesConfigSchema,
    defaults: DEFAULT_EXTERNAL_GAMES_CONFIG,
    liveConsumers: ['external_games_refresh', 'api_external_games'],
  }),
  scheduler: module({
    id: 'scheduler',
    schema: SchedulerConfigSchema,
    defaults: DEFAULT_SCHEDULER_CONFIG,
    liveConsumers: ['scheduler'],
    envOverrides: ['JOB_CRONS'],
  }),
}

export type ConfigModuleId = keyof typeof CONFIG_MODULES
export const CONFIG_MODULE_IDS = Object.keys(CONFIG_MODULES).sort() as ConfigModuleId[]

/** The runtime value type of each registered module. */
export type ConfigRuntime<K extends ConfigModuleId> =
  (typeof CONFIG_MODULES)[K] extends ConfigModuleDefinition<infer T, infer R>
    ? R extends unknown
      ? R
      : T
    : never

export const CONFIG_REGISTRY = createConfigRegistry(
  Object.values(CONFIG_MODULES) as ConfigModuleDefinition[],
)
