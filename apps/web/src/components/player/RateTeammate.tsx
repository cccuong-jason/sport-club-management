'use client'

import { useTranslations } from 'next-intl'
import type { PlayerAttribute } from '@scm/contract'
import { rateTeammateAction } from '@/app/[locale]/(main)/matches/actions'
import { useAction } from '@/hooks/use-action'

/** One teammate: a score from 1 to 5 for what the rater saw. */
export function RateTeammate({
  clubId,
  matchId,
  entryId,
  name,
  scores,
}: {
  clubId: string
  matchId: string
  entryId: string
  name: string
  scores: { id: PlayerAttribute; value: number | null }[]
}) {
  const t = useTranslations('PlayerCard')
  const { pending, run } = useAction()
  return (
    <form
      // Not `action`: React would reset the fields to what the page was drawn with.
      onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        run(() => rateTeammateAction(clubId, matchId, entryId, form))
      }}
      className="rounded-card bg-surface p-6"
      data-rate
    >
      <h2 className="break-words text-lg font-semibold">{name}</h2>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {scores.map((s) => (
          <label key={s.id} className="flex flex-col gap-1 text-sm font-medium">
            {t(`attributes.${s.id}`)}
            <select
              name={s.id}
              defaultValue={s.value ?? ''}
              className="h-12 rounded-lg border-0 bg-surface-raised px-3.5 text-base"
            >
              <option value="">{t('ratings.skip')}</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <button
        type="submit"
        disabled={pending}
        aria-label={t('ratings.saveFor', { name })}
        className="btn btn-primary mt-5"
      >
        {t('ratings.save')}
      </button>
    </form>
  )
}
