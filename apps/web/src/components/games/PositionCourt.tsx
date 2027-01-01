'use client'

import type { GamePosition } from '@scm/contract'
import { useTranslations } from 'next-intl'
import { Icon } from '@/components/icons/Icon'
import { CourtFloor, CourtShirt, courtStyle } from '@/components/play/Court'

const ROWS: readonly (readonly GamePosition[])[] = [['fw'], ['df', 'mf'], ['gk']]

/** The positions a team is short of, on its pitch: a press on a shirt asks for one more, the minus for one less. */
export function PositionCourt({
  sport,
  value,
  max,
  onChange,
}: {
  sport: string
  value: Record<GamePosition, number>
  max: number
  onChange: (v: Record<GamePosition, number>) => void
}) {
  const t = useTranslations('GameForm')
  const tMatch = useTranslations('Match')
  return (
    <div
      role="group"
      aria-label={t('positions')}
      className="game-court position-court"
      style={courtStyle(sport)}
    >
      <CourtFloor sport={sport} rows={ROWS.length}>
        <div className="position-rows">
          {ROWS.map((row) => (
            <div key={row[0]}>
              {row.map((p) => {
                const n = value[p]
                const name = tMatch(`positions.${p}`)
                const set = (to: number) =>
                  onChange({ ...value, [p]: Math.min(max, Math.max(0, to)) })
                return (
                  <div key={p} role="group" aria-label={name} data-empty={n === 0 || undefined}>
                    <button
                      type="button"
                      aria-label={t('fewer', { what: name })}
                      aria-disabled={n === 0}
                      onClick={() => set(n - 1)}
                    >
                      <Icon name="minus" upright />
                    </button>
                    <button
                      type="button"
                      aria-label={t('more', { what: name })}
                      aria-disabled={n === max}
                      onClick={() => set(n + 1)}
                    >
                      <CourtShirt open />
                      <span aria-hidden>
                        {n} {name.toLocaleLowerCase()}
                      </span>
                    </button>
                    <output className="sr-only">{t('positionCount', { count: n, name })}</output>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </CourtFloor>
    </div>
  )
}
