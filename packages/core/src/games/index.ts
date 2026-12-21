export * from './repository'
export { GameError } from './domain/errors'
export {
  GAME_RULES,
  chooseSlot,
  confirmDeadline,
  isLateLeave,
  leaveFreeUntil,
  slotState as gameSlotState,
  slotsFor,
} from './domain/rules'
