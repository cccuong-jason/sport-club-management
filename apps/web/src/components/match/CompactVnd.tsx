import { getTranslations } from 'next-intl/server'
import type { CompactUnits } from '@/lib/money'

/** Compact units from the messages, for server components. */
export async function compactUnits(): Promise<CompactUnits> {
  const t = await getTranslations('Money')
  return {
    thousands: (amount: string) => t('thousands', { amount }),
    millions: (amount: string) => t('millions', { amount }),
  }
}
