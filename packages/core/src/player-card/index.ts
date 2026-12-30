/*
 * Player card (ADR 0039): rosters, verified reputation, team skill from results, peer ratings,
 * the public card and the player's data rights. Pure rules live in ./domain.
 */
export * from './repository'
export { CARD_PHOTO_BUDGET, PHOTO_REPORT_BUDGET } from './domain/budgets'
export { noCardImageRenderer, type CardImage, type PlayerCardImageRenderer } from './renderer'
export {
  aggregateAttributes,
  PLAYER_CARD_RULES,
  PLAYER_BADGES,
  PlayerCardError,
  rateTeams as rateTeamSkills,
  type AttributeStat,
  type PlayerCardRules,
  type RatingRecord,
} from './domain'
