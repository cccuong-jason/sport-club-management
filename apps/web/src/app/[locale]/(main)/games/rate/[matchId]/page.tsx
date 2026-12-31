import { getLocale } from 'next-intl/server'
import { redirect } from '@/i18n/routing'

/** Marks from 1 to 5 gave way to strengths (ADR 0076): an old link leads to them. */
export default async function RatePage({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params
  redirect({ href: `/games/strengths/match/${matchId}`, locale: await getLocale() })
}
