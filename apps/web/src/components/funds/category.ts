import type { useTranslations } from 'next-intl'

/** Categories the app writes itself; any other is what an admin typed. */
const OWN = ['monthly', 'penalty', 'custom', 'match_fee'] as const

/** What a ledger entry was for, when its own words are gone or were never given. */
export function categoryLabel(
  category: string | null,
  t: ReturnType<typeof useTranslations<'Funds'>>,
): string | null {
  const own = OWN.find((c) => c === category)
  return own ? t(`categories.${own}`) : category
}
