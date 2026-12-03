'use client'

import { Megaphone } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { announceResults } from '@/app/[locale]/(main)/voting/actions'
import { Button } from '@/components/ui/button'
import { useAction } from '@/hooks/use-action'

export function AnnounceButton({ matchId }: { matchId: string }) {
  const { pending, run } = useAction()
  const t = useTranslations('Voting')
  return (
    <Button disabled={pending} onClick={() => run(() => announceResults(matchId))}>
      <Megaphone className="mr-2 h-4 w-4" aria-hidden /> {t('announce')}
    </Button>
  )
}
