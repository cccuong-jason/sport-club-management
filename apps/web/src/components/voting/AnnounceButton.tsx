'use client'

import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import { announceResults } from '@/app/[locale]/(main)/voting/actions'
import { Button } from '@/components/ui/button'
import { useAction } from '@/hooks/use-action'

export function AnnounceButton({ matchId }: { matchId: string }) {
  const { pending, run } = useAction()
  const t = useTranslations('Voting')
  return (
    <Button disabled={pending} onClick={() => run(() => announceResults(matchId))}>
      <Icon name="news" className="mr-2 h-4 w-4" /> {t('announce')}
    </Button>
  )
}
