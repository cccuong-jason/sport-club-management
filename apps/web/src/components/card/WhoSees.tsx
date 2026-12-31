'use client'

import { useTranslations } from 'next-intl'
import dynamic from 'next/dynamic'
import { useState } from 'react'
import { saveVisibility } from '@/app/[locale]/(main)/profile/card/actions'
import { Segmented } from '@/components/layout/parts'
import { useAction } from '@/hooks/use-action'

const GoPublic = dynamic(
  () => import(/* webpackChunkName: "card" */ './GoPublic').then((m) => m.GoPublic),
  { ssr: false },
)

/**
 * Who can open the card's link (ADR 0039). Private takes effect at once, without a question; public
 * asks once and says what others will see. What is shown as chosen is what the server holds.
 */
export function WhoSees({
  isPublic,
  known,
  data,
}: {
  isPublic: boolean
  /** The card was public before: its old link works again. */
  known: boolean
  /** Parts of the card's data that no page shows, but that others can read. */
  data: 'level' | 'foot' | 'both' | null
}) {
  const t = useTranslations('Card.sees')
  const { pending, run } = useAction()
  const [asking, setAsking] = useState(false)
  const save = (to: 'public' | 'private') => run(() => saveVisibility(to))
  return (
    <div className="mt-3 max-w-md" aria-busy={pending}>
      <Segmented
        label={t('label')}
        current={isPublic ? 'public' : 'private'}
        options={[
          { id: 'private', label: t('private') },
          { id: 'public', label: t('public') },
        ]}
        onPick={(to) => {
          if (pending || (to === 'public') === isPublic) return
          if (to === 'public') setAsking(true)
          else save('private')
        }}
      />
      {asking && (
        <GoPublic
          known={known}
          data={data}
          onYes={() => save('public')}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  )
}
