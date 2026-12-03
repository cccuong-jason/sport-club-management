'use server'

import { revalidatePath } from 'next/cache'
import { VoteInput } from '@scm/contract'
import { DomainError, getEvent, matchResults, submitVote as submitVoteRepo } from '@scm/core'
import { clubAction, fail } from '@/lib/server/action'
import { notify } from '@/lib/server/notify'

function reasons(list: unknown, other: string | undefined) {
  const arr = Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  return other?.trim() ? [...arr, other.trim()] : arr
}

export async function submitVote(matchId: string, formData: FormData) {
  const json = (k: string): unknown => {
    try {
      return JSON.parse(String(formData.get(k) ?? '[]'))
    } catch {
      return []
    }
  }
  const parsed = VoteInput.safeParse({
    first: String(formData.get('first') ?? ''),
    firstReasons: json('firstReasons'),
    firstOtherReason: String(formData.get('firstOtherReason') ?? ''),
    second: String(formData.get('second') ?? ''),
    secondReasons: json('secondReasons'),
    secondOtherReason: String(formData.get('secondOtherReason') ?? ''),
    third: String(formData.get('third') ?? ''),
    thirdReasons: json('thirdReasons'),
    thirdOtherReason: String(formData.get('thirdOtherReason') ?? ''),
  })
  if (!parsed.success) return fail('votingPickThree')
  const v = parsed.data
  const r = await clubAction(
    (db, ctx) =>
      submitVoteRepo(db, ctx, matchId, {
        first: v.first,
        second: v.second,
        third: v.third,
        reasons: {
          first: reasons(v.firstReasons, v.firstOtherReason),
          second: reasons(v.secondReasons, v.secondOtherReason),
          third: reasons(v.thirdReasons, v.thirdOtherReason),
        },
      }),
    {
      success: 'votingSubmitted',
      conflict: 'votingAlreadyVoted',
      validation_failed: 'votingInvalid',
      not_found: 'votingNotFound',
    },
  )
  revalidatePath(`/voting/${matchId}`)
  return r
}

/** Tells this club's active members who won. Nobody outside the club. */
export async function announceResults(matchId: string) {
  const r = await clubAction(
    async (db, ctx) => {
      if (ctx.role !== 'admin') throw new DomainError('forbidden', 'admin only')
      const [event, results] = await Promise.all([
        getEvent(db, ctx, matchId),
        matchResults(db, ctx, matchId),
      ])
      const winner = results.ranking[0]
      if (!winner) throw new DomainError('conflict', 'no votes')
      await notify(db, ctx, {
        to: 'members',
        type: 'success',
        messageKey: 'votingMvp',
        params: { match: event.title, player: winner.name },
        link: `/voting/${matchId}`,
      })
    },
    { success: 'votingAnnounced', conflict: 'votingNoVotes' },
  )
  revalidatePath(`/voting/${matchId}`)
  return r
}
