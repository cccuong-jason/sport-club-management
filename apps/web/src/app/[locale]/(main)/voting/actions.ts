'use server'

import { revalidatePath } from 'next/cache'
import { VoteInput } from '@scm/contract'
import {
  DomainError,
  getEvent,
  matchResults,
  notify,
  submitVote as submitVoteRepo,
} from '@scm/core'
import { clubAction } from '@/lib/server/action'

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
  if (!parsed.success) return { success: false, message: 'Hãy chọn 3 cầu thủ khác nhau.' }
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
      success: 'Đã gửi phiếu bầu',
      conflict: 'Bạn đã bầu cho trận này rồi',
      validation_failed: 'Không thể tự bầu cho mình; hãy chọn 3 cầu thủ khác nhau.',
      not_found: 'Cầu thủ hoặc trận đấu không hợp lệ',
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
        message: `MVP trận ${event.title}: ${winner.name}`,
        link: `/voting/${matchId}`,
      })
    },
    { success: 'Đã công bố kết quả cho cả đội', conflict: 'Chưa có phiếu bầu nào' },
  )
  revalidatePath(`/voting/${matchId}`)
  return r
}
