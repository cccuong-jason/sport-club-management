/*
 * Repository functions of the matches domain. Every export here takes a
 * context (or is the share-link/webhook entry point) and has a case in
 * test/matches-isolation.int.test.ts.
 */
export {
  acceptMatchPost,
  answerSettlementWaiver,
  cancelMatch,
  checkInToMatch,
  confirmDepositReceived,
  confirmMatchResult,
  createMatchPost,
  getClubMatch,
  getLatestClubResult,
  getMatchPostByShareToken,
  listClubMatches,
  listMatchDeposits,
  listOpenMatchPosts,
  openMatchPost,
  proposeSettlementWaiver,
  rateOpponent,
  reportMatchResult,
  type ClubResultDto,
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
export {
  confirmObligationReceipt,
  getObligation,
  listMatchEvents,
  listObligations,
  markObligationPaid,
  openObligationDispute,
  resolveObligationDispute,
  writeOffObligation,
  type MatchEventDto,
  type SettlementObligationDto,
  type SettlementWaiverDto,
} from './settlement'
export {
  appealResultDispute,
  getResultDispute,
  type ResultClaimDto,
  type ResultDisputeCoreDto,
  type ResultDisputeDto,
} from './result-disputes'
export {
  getMatchAttendance,
  setMemberMatchAttendance,
  setMyMatchAttendance,
  setOrganiserNote,
  type MatchAttendanceSheetDto,
} from './attendance'
export type {
  AttendanceAnswerDto,
  MatchAttendanceSummaryDto,
  OrganiserNoteDto,
} from './attendance-store'
