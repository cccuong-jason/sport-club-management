'use client'

import { useTranslations } from 'next-intl'
import { announceResults } from '@/app/[locale]/(main)/voting/actions'
import { useAction } from '@/hooks/use-action'

/** The page's main action once the admin has voted, an aside before that. */
export function AnnounceButton({ matchId, main }: { matchId: string; main: boolean }) {
  const { pending, run } = useAction()
  const t = useTranslations('Voting')
  return (
    <button
      type="button"
      className={`btn ${main ? 'btn-primary' : 'btn-secondary btn-small'}`}
      disabled={pending}
      onClick={() => run(() => announceResults(matchId))}
    >
      {t('announce')}
    </button>
  )
}
