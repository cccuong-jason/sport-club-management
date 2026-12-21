import { getTranslations } from 'next-intl/server'
import { formatVnd, formatVndCompact, type CompactUnits } from '@/lib/money'

/** Compact units from the messages, for server components. */
export async function compactUnits(): Promise<CompactUnits> {
  const t = await getTranslations('Money')
  return {
    thousands: (amount: string) => t('thousands', { amount }),
    millions: (amount: string) => t('millions', { amount }),
  }
}

/** "150K" on screen, the full amount for screen readers. */
export async function CompactVnd({ amount, className }: { amount: number; className?: string }) {
  const units = await compactUnits()
  return (
    <span className={className}>
      <span aria-hidden>{formatVndCompact(amount, units)}</span>
      <span className="sr-only">{formatVnd(amount)}</span>
    </span>
  )
}
