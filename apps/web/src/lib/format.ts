const vnd = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
})

/** 150000 -> "150.000 ₫". Money is integer VND everywhere. */
export function formatVnd(amount: number): string {
  return vnd.format(amount)
}

const TZ = 'Asia/Ho_Chi_Minh'

/** "T7, 14/12/2026" */
export function formatDate(d: Date | string, opts: { weekday?: boolean } = {}): string {
  const date = typeof d === 'string' ? new Date(d) : d
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: TZ,
    weekday: opts.weekday ? 'short' : undefined,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

export function formatDateTime(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

/** "2 giờ trước" */
export function formatRelative(d: Date | string, now = new Date()): string {
  const date = typeof d === 'string' ? new Date(d) : d
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000)
  const rtf = new Intl.RelativeTimeFormat('vi', { numeric: 'auto' })
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ]
  for (const [unit, s] of steps) {
    if (Math.abs(seconds) >= s) return rtf.format(Math.round(seconds / s), unit)
  }
  return rtf.format(seconds, 'second')
}

export const SPORT_LABELS: Record<string, string> = {
  football: 'Bóng đá',
  futsal: 'Futsal',
  basketball: 'Bóng rổ',
  volleyball: 'Bóng chuyền',
  badminton: 'Cầu lông',
  tennis: 'Quần vợt',
  pickleball: 'Pickleball',
  other: 'Khác',
}
