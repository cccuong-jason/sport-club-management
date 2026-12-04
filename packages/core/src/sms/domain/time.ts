/*
 * Local dates and times for SMS (Asia/Ho_Chi_Minh, UTC+7 all year, no DST). Budgets count
 * per local day; times in messages are local.
 */

const OFFSET_MS = 7 * 3_600_000
const pad = (n: number) => String(n).padStart(2, '0')

/** The local calendar day (YYYY-MM-DD) of an instant. */
export function localDay(at: Date): string {
  const t = new Date(at.getTime() + OFFSET_MS)
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** "18:30 06/03": local time and day of month, as SMS shows it. */
export function formatSmsTime(at: Date): string {
  const t = new Date(at.getTime() + OFFSET_MS)
  return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())} ${pad(t.getUTCDate())}/${pad(t.getUTCMonth() + 1)}`
}
