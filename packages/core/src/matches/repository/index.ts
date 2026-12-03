/*
 * Repository functions of the matches domain. Every export here takes a
 * context (or is the share-link/webhook entry point) and has a case in
 * test/matches-isolation.int.test.ts.
 */
export {
  acceptMatchPost,
  cancelMatch,
  checkInToMatch,
  confirmDepositReceived,
  confirmMatchResult,
  createMatchPost,
  getClubMatch,
  getMatchPostByShareToken,
  listClubMatches,
  listMatchDeposits,
  listOpenMatchPosts,
  openMatchPost,
  rateOpponent,
  reportMatchResult,
  type DepositDto,
  type MatchPostPublicView,
  type MatchResultDto,
  type MatchViewDto,
} from './matches'
export {
  getPaymentAccount,
  issueSepayWebhookKey,
  listBankTransactions,
  receivePaymentWebhook,
  setPaymentAccount,
  type BankTransactionDto,
  type PaymentAccountDto,
  type WebhookOutcome,
} from './payments'
export { getTeamReputation, type TeamReputationView } from './reputation'
