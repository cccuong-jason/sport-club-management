import { BankAccount, type OrganiserPaymentAccountView } from '@scm/contract'
import { and, eq, inArray } from 'drizzle-orm'
import type { Database } from '../../db/client'
import {
  gameBankTransactions,
  gamePlaces,
  games,
  organiserPaymentAccounts,
} from '../../db/games-schema'
import { DomainError, type UserContext } from '../../domain/context'
import { reconcile, referencesIn, type DepositCandidate } from '../../matches/domain/reconciliation'
import {
  hashApiKey,
  newApiKey,
  sepayProvider,
  sha256Hex,
  type PaymentProvider,
} from '../../matches/payments'
import type { WebhookOutcome } from '../../matches/repository/payments'
import { notFound } from '../../repositories/guards'
import { GameError } from '../domain/errors'
import { GAME_RULES } from '../domain/rules'
import { lockGame, logGameEvent } from './games'
import { withGameSystem, withGameUser } from './tx'

/*
 * Game payments (ADR 0053, ADR 0022): each player pays the organiser directly, by VietQR to
 * the organiser's own account. The platform holds nothing; it marks a place paid when the
 * organiser says so or when the organiser's own SePay webhook reports a transfer with the
 * place's exact reference and amount.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function getOrganiserPaymentAccount(
  db: Database,
  user: UserContext,
): Promise<OrganiserPaymentAccountView> {
  return withGameUser(db, user, async (tx) => {
    const [a] = await tx
      .select()
      .from(organiserPaymentAccounts)
      .where(eq(organiserPaymentAccounts.userId, user.userId))
    if (!a) throw notFound('Payment account')
    return {
      bankBin: a.bankBin,
      accountNumber: a.accountNumber,
      accountName: a.accountName,
      sepayConnected: !!a.sepayKeyHash,
    }
  })
}

/** Sets the caller's receiving account. Games opened later snapshot it. */
export async function setOrganiserPaymentAccount(
  db: Database,
  user: UserContext,
  raw: BankAccount,
): Promise<OrganiserPaymentAccountView> {
  const r = BankAccount.safeParse(raw)
  if (!r.success) throw new DomainError('validation_failed', 'Invalid bank account')
  const input = r.data
  return withGameUser(db, user, async (tx) => {
    const [a] = await tx
      .insert(organiserPaymentAccounts)
      .values({ userId: user.userId, ...input })
      .onConflictDoUpdate({ target: organiserPaymentAccounts.userId, set: { ...input } })
      .returning()
    return { ...input, sepayConnected: !!a!.sepayKeyHash }
  })
}

/** Issues (or rotates) the SePay key for the caller's account; shown once, stored hashed. */
export async function issueOrganiserSepayKey(
  db: Database,
  user: UserContext,
): Promise<{ provider: 'sepay'; apiKey: string; webhookPath: string }> {
  const apiKey = newApiKey()
  return withGameUser(db, user, async (tx) => {
    const [a] = await tx
      .update(organiserPaymentAccounts)
      .set({ sepayKeyHash: hashApiKey(apiKey) })
      .where(eq(organiserPaymentAccounts.userId, user.userId))
      .returning({ userId: organiserPaymentAccounts.userId })
    if (!a) throw new GameError('payment_account_required')
    return {
      provider: 'sepay',
      apiKey,
      webhookPath: `/v1/webhooks/sepay/organisers/${user.userId}`,
    }
  })
}

/**
 * A SePay webhook for an organiser's account. Stored once per provider transaction id; marks a
 * place paid only when exactly one unpaid confirmed place of this organiser carries the
 * reference and the exact amount (never on a guess; ADR 0022).
 */
export async function receiveOrganiserPaymentWebhook(
  db: Database,
  organiserId: string,
  authorization: string | null | undefined,
  rawBody: string,
  provider: PaymentProvider = sepayProvider,
  now: Date = new Date(),
): Promise<WebhookOutcome> {
  if (!UUID.test(organiserId)) throw new GameError('webhook_unauthorized')
  return withGameSystem(db, async (tx) => {
    const [account] = await tx
      .select({ keyHash: organiserPaymentAccounts.sepayKeyHash })
      .from(organiserPaymentAccounts)
      .where(eq(organiserPaymentAccounts.userId, organiserId))
    if (!provider.authenticate(authorization, account?.keyHash ?? null)) {
      throw new GameError('webhook_unauthorized')
    }
    let body: unknown
    try {
      body = JSON.parse(rawBody)
    } catch {
      throw new DomainError('validation_failed', 'Webhook body is not JSON')
    }
    const incoming = provider.parse(body)
    const prefix = GAME_RULES.referencePrefix
    const refs = incoming.direction === 'in' ? referencesIn(incoming, prefix) : []
    const places =
      refs.length === 0
        ? []
        : await tx
            .select({
              id: gamePlaces.id,
              gameId: gamePlaces.gameId,
              ref: gamePlaces.paymentRef,
              amount: gamePlaces.amountDue,
              state: gamePlaces.state,
              paidAt: gamePlaces.paidAt,
              account: games.payeeAccountNumber,
            })
            .from(gamePlaces)
            .innerJoin(games, eq(games.id, gamePlaces.gameId))
            .where(
              and(eq(gamePlaces.organiserId, organiserId), inArray(gamePlaces.paymentRef, refs)),
            )
    // reconcile() speaks deposits: an unpaid confirmed place is "pending".
    const candidates: DepositCandidate[] = places.map((p) => ({
      id: p.id,
      referenceCode: p.ref!,
      amount: p.amount,
      status:
        p.paidAt === null && (p.state === 'confirmed' || p.state === 'no_show')
          ? 'pending'
          : 'paid',
      payeeAccountNumber: p.account ?? '',
    }))
    const result = reconcile(incoming, candidates, prefix)
    const reason = result.status === 'matched' ? null : result.reason
    const [stored] = await tx
      .insert(gameBankTransactions)
      .values({
        organiserId,
        provider: incoming.provider,
        providerTxId: incoming.providerTxId,
        direction: incoming.direction,
        amount: incoming.amount,
        content: incoming.content,
        providerCode: incoming.providerCode,
        accountNumber: incoming.accountNumbers[0] ?? null,
        occurredAt: incoming.occurredAt,
        payloadHash: sha256Hex(rawBody),
        matchStatus: result.status,
        reason,
        placeId: result.status === 'matched' ? result.depositId : null,
      })
      .onConflictDoNothing()
      .returning({ id: gameBankTransactions.id })
    if (!stored) {
      const [prior] = await tx
        .select({ status: gameBankTransactions.matchStatus, reason: gameBankTransactions.reason })
        .from(gameBankTransactions)
        .where(
          and(
            eq(gameBankTransactions.organiserId, organiserId),
            eq(gameBankTransactions.provider, incoming.provider),
            eq(gameBankTransactions.providerTxId, incoming.providerTxId),
          ),
        )
      return { duplicate: true, matchStatus: prior!.status, reason: prior!.reason }
    }
    if (result.status === 'matched') {
      const place = places.find((p) => p.id === result.depositId)!
      const g = await lockGame(tx, place.gameId)
      const [paid] = await tx
        .update(gamePlaces)
        .set({ paidAt: now, paidBy: 'sepay' })
        .where(and(eq(gamePlaces.id, place.id), eq(gamePlaces.organiserId, organiserId)))
        .returning()
      if (g && paid) {
        await logGameEvent(tx, g, {
          kind: 'paid',
          actor: 'system',
          actorUserId: null,
          at: now,
          place: paid,
        })
      }
    }
    return { duplicate: false, matchStatus: result.status, reason }
  })
}
