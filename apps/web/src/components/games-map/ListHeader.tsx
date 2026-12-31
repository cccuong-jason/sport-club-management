'use client'

import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { inBox, type MapBox } from '@/lib/map-box'
import { useOrigin } from '@/lib/viewer-position'
import { FiltersButton } from './FiltersButton'

/** The list's one line over the map's view: how many games, the filters and "Create a game". */
export function ListHeader({
  count,
  atLeast,
  view,
  active,
  create,
}: {
  count: number
  /** The map stopped at its limit of places. */
  atLeast: boolean
  /** Where they are; around the player only when the player is there. */
  view: MapBox
  active: number
  create: ReactNode
}) {
  const t = useTranslations('GamesMap')
  const from = useOrigin()
  const near = from !== null && from.area === null && inBox(view, from.at)
  return (
    <div className="list-header">
      {/* The status line announces changes (role=status); this heading does not repeat them. */}
      <h2 tabIndex={-1} className="deck-title">
        {t(near ? 'header.near' : 'header.here', { count, plus: atLeast ? '+' : '' })}
      </h2>
      <FiltersButton
        on={active > 0}
        label={
          active > 0
            ? `${t('filters.open')}, ${t('filters.active', { count: active })}`
            : t('filters.open')
        }
      />
      {create}
    </div>
  )
}
