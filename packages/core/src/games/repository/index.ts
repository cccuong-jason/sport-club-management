/*
 * Repository functions of the games domain (ADR 0053). Every export that takes a caller has a
 * case in test/games-isolation.int.test.ts.
 */
export {
  acceptGamePlace,
  cancelGame,
  confirmGamePlace,
  createGame,
  getGame,
  joinGame,
  leaveGame,
  listClubGames,
  listMyGames,
  lockGameLineup,
  markGameNoShow,
  removeGamePlace,
  setGamePlacePaid,
  unlockGameLineup,
  updateGame,
} from './games'
export {
  getOrganiserPaymentAccount,
  issueOrganiserSepayKey,
  receiveOrganiserPaymentWebhook,
  setOrganiserPaymentAccount,
} from './payments'
export { runGameSweep, type GameSweepResult } from './sweep'
export { getPublicGame, searchOpenFeed, searchOpenGamePins, searchOpenGames } from './discovery'
