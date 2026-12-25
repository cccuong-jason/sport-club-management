'use client'

import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import { useEffect, type RefObject } from 'react'

/*
 * The filters sheet (ADR 0055): the day picker (phones; desktop has the date strip too) and
 * the list's notes, in a native modal <dialog>: focus stays inside, Esc closes it,
 * focus returns to the button. Its own chunk: it mounts (and opens) the first time it is asked
 * for, then the shell opens it through `ref`.
 */
export default function FiltersSheet({
  ref,
  title,
  day,
  days,
  unplaced,
  more,
  onDay,
}: {
  ref: RefObject<HTMLDialogElement | null>
  title: string
  day: string | null
  days: { key: string; label: string }[]
  unplaced: number
  more: boolean
  onDay: (day: string | null) => void
}) {
  const t = useTranslations('GamesMap')
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal()
  }, [ref])
  const onClose = () => ref.current?.close()
  return (
    <dialog
      ref={ref}
      id="games-filters"
      aria-label={title}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className="mb-0 mt-auto max-h-[85dvh] w-full max-w-full rounded-t-[1.75rem] bg-popover p-0 text-foreground shadow-float backdrop:bg-board/70 lg:m-auto lg:max-w-md lg:rounded-[1.75rem]"
    >
      <div className="flex flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-3">
          <h2 className="deck-title">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('filters.close')}
            className="-mr-2 grid size-11 place-items-center rounded-xl text-muted-foreground hover:bg-surface-raised hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Icon name="close" className="size-5" />
          </button>
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-semibold">{t('days.label')}</span>
          <select
            value={day ?? ''}
            onChange={(e) => {
              onDay(e.target.value || null)
              onClose()
            }}
            className="h-12 rounded-xl border-0 bg-surface-raised px-3 text-base"
          >
            <option value="">{t('days.all')}</option>
            {days.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        {(unplaced > 0 || more) && (
          <div className="flex flex-col gap-1 text-sm text-muted-foreground">
            {more && <p>{t('more')}</p>}
            {unplaced > 0 && <p>{t('unplaced', { count: unplaced })}</p>}
          </div>
        )}
      </div>
    </dialog>
  )
}
