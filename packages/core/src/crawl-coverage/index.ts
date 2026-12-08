/*
 * Coverage reporting, change detection with an adaptive recrawl schedule, and social targets
 * in the source registry (ADR 0036).
 */
export * from './domain'
export * from './repository/changes'
export * from './repository/coverage'
export * from './repository/social-targets'
export { CRAWL_COVERAGE_TABLES } from '../db/crawl-coverage-schema'
