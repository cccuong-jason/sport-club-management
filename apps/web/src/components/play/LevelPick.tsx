'use client'

import { useTranslations } from 'next-intl'
import { useRef, type PointerEvent } from 'react'
import { LEVEL_BANDS, LevelPicture, type LevelBand } from './LevelPicture'

type Range = { min: LevelBand; max: LevelBand }

/**
 * From which level to which. A press or a drag moves the nearer end, a press on an end leaves that level
 * alone; for keys and screen readers there are two sliders that say the level's name.
 */
export function LevelPick({
  sport,
  value,
  onChange,
}: {
  sport: string | null
  value: Range
  onChange: (v: Range) => void
}) {
  const t = useTranslations('Match')
  const held = useRef<{ end: 'min' | 'max'; from: LevelBand; moved: boolean } | null>(null)

  /** Each level is as wide as its word, so the cells themselves say where the finger is. */
  const bandAt = (e: PointerEvent<HTMLElement>): LevelBand => {
    const cells = [...e.currentTarget.querySelectorAll('[data-cell]')]
    const at = cells.findIndex((c) => e.clientX < c.getBoundingClientRect().right)
    return LEVEL_BANDS[at === -1 ? 4 : at]!
  }
  const move = (end: 'min' | 'max', band: LevelBand) => {
    // An end pushed past the other one takes it along.
    const next =
      end === 'min'
        ? { min: band, max: band > value.max ? band : value.max }
        : { min: band < value.min ? band : value.min, max: band }
    if (next.min !== value.min || next.max !== value.max) onChange(next)
  }

  return (
    <div
      role="group"
      aria-label={t('card.level.label')}
      className="level-pick"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const band = bandAt(e)
        const end = band - value.min < value.max - band ? 'min' : 'max'
        held.current = { end, from: band, moved: false }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const h = held.current
        if (!h) return
        const band = bandAt(e)
        if (!h.moved && band === h.from) return
        h.moved = true
        move(h.end, band)
      }}
      onPointerUp={() => {
        const h = held.current
        held.current = null
        if (!h || h.moved) return
        if (h.from === value.min || h.from === value.max) onChange({ min: h.from, max: h.from })
        else move(h.end, h.from)
      }}
      onPointerCancel={() => (held.current = null)}
    >
      {LEVEL_BANDS.map((band) => (
        <span
          key={band}
          aria-hidden
          style={{ gridColumn: band }}
          data-cell
          data-on={(band >= value.min && band <= value.max) || undefined}
          data-first={band === value.min || undefined}
          data-last={band === value.max || undefined}
        >
          <LevelPicture sport={sport} band={band} />
          {t(`levels.${band}`)}
        </span>
      ))}
      {(['min', 'max'] as const).map((end) => (
        <input
          key={end}
          type="range"
          min={1}
          max={5}
          step={1}
          value={value[end]}
          data-end={end}
          style={{ gridColumn: value[end] }}
          aria-label={t(end === 'min' ? 'card.level.from' : 'card.level.to')}
          aria-valuetext={t(`levels.${value[end]}`)}
          onChange={(e) => move(end, Number(e.target.value) as LevelBand)}
        />
      ))}
    </div>
  )
}
