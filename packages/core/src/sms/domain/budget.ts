/*
 * SMS cost guards (ADR 0030). SMS is the only channel that costs per message, so it has two
 * caps per local day (Asia/Ho_Chi_Minh): per recipient user and for the whole platform. The
 * database counters (sms_daily_usage) enforce them atomically; this is the rule they apply.
 */

export type SmsCaps = {
  /** SMS one user may receive per local day (critical notifications only). */
  perUserPerDay: number
  /** SMS the platform sends per local day, notifications and claim codes together. */
  globalPerDay: number
}

/** Starting values; the owner sets real ones with SMS_PER_USER_PER_DAY / SMS_DAILY_BUDGET. */
export const DEFAULT_SMS_CAPS: SmsCaps = { perUserPerDay: 4, globalPerDay: 300 }

export type SmsCapRefusal = 'sms_user_cap' | 'sms_budget_exhausted'

/**
 * Whether one more SMS may go out, given what was used today. `userUsed` is null for an SMS
 * with no recipient user (a claim code to a venue's number): only the global cap applies.
 * The global cap is checked first: when the platform is out of budget, that is the reason.
 */
export function smsCapRefusal(
  used: { userUsed: number | null; globalUsed: number },
  caps: SmsCaps = DEFAULT_SMS_CAPS,
): SmsCapRefusal | null {
  if (used.globalUsed >= caps.globalPerDay) return 'sms_budget_exhausted'
  if (used.userUsed !== null && used.userUsed >= caps.perUserPerDay) return 'sms_user_cap'
  return null
}

/** Caps from the environment; a missing or invalid value keeps its default (zero turns SMS off). */
export function smsCapsFromEnv(env: {
  SMS_PER_USER_PER_DAY?: string
  SMS_DAILY_BUDGET?: string
}): SmsCaps {
  const n = (v: string | undefined, fallback: number) => {
    if (v === undefined || v.trim() === '') return fallback
    const x = Number(v)
    return Number.isInteger(x) && x >= 0 ? x : fallback
  }
  return {
    perUserPerDay: n(env.SMS_PER_USER_PER_DAY, DEFAULT_SMS_CAPS.perUserPerDay),
    globalPerDay: n(env.SMS_DAILY_BUDGET, DEFAULT_SMS_CAPS.globalPerDay),
  }
}
