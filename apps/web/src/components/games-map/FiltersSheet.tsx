'use client'

import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, type ReactNode, type RefObject } from 'react'

/*
 * The filters sheet (ADR 0055): the day picker (phones; desktop has the date strip too), the
 * list's notes and the legend, in a native modal <dialog>: focus stays inside, Esc closes it,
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
  legend,
  onDay,
}: {
  ref: RefObject<HTMLDialogElement | null>
  title: string
  day: string | null
  days: { key: string; label: string }[]
  unplaced: number
  more: boolean
  legend: ReactNode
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
      className="mb-0 mt-auto max-h-[85dvh] w-full max-w-full bg-popover p-0 text-foreground shadow-float backdrop:bg-board/70 lg:m-auto lg:max-w-md"
    >
      <div className="flex flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-3">
          <h2 className="caps text-xl">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('filters.close')}
            className="-mr-2 grid size-11 place-items-center text-muted-foreground hover:bg-surface-raised hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="caps text-muted-foreground">{t('days.label')}</span>
          <select
            value={day ?? ''}
            onChange={(e) => {
              onDay(e.target.value || null)
              onClose()
            }}
            className="h-11 border-0 bg-surface-raised px-2 text-sm"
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
        {legend}
      </div>
    </dialog>
  )
}
