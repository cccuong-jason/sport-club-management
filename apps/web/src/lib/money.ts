const vnd = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
})

/** 150000 -> "150.000 ₫" in every locale. Money is integer VND everywhere. */
export function formatVnd(amount: number): string {
  return vnd.format(amount)
}

const compactThousands = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })
const compactMillions = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

/** The unit words of compact amounts, from the messages (`Money.thousands`, `Money.millions`). */
export type CompactUnits = {
  thousands: (amount: string) => string
  millions: (amount: string) => string
}

/**
 * 150000 -> "150K", 1800000 -> "1,8tr" (units from the messages): the short form for cards and
 * list rows. Detail pages show the full amount (`formatVnd`); under 1000 stays full too. Never
 * rounds by more than the shown digits (two for millions, one for thousands).
 */
export function formatVndCompact(amount: number, units: CompactUnits): string {
  const abs = Math.abs(amount)
  if (abs >= 1_000_000) return units.millions(compactMillions.format(amount / 1_000_000))
  if (abs >= 1_000) return units.thousands(compactThousands.format(amount / 1_000))
  return formatVnd(amount)
}
