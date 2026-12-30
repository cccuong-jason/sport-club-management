'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AreaMark } from '@/components/games-map/AreaMark'
import { Icon } from '@/components/icons/Icon'
import { areasOf, fold, type AreaTile } from '@/lib/area-outline'
import { drawn } from '@/lib/flat-map'
import '@/styles/map-areas.css'
import type { Land } from './use-land'

/*
 * Where one person sets out from, and what to call them (ADR 0077): the wards of a province by name and
 * shape, in a native modal dialog. Nothing here is sent but the chosen ward's code.
 */

/** Tiles drawn before somebody types: a province has up to 168. */
const PAGE = 30
export const NAME_MAX = 12

export default function WardPicker({
  name,
  fallback,
  province,
  chosen,
  onName,
  onProvince,
  onPick,
  onRemove,
  onClose,
}: {
  name: string
  /** What they are called without a name: the colour of their shirt. */
  fallback: string
  province: string
  chosen: string | null
  onName: (name: string) => void
  onProvince: (id: string) => void
  onPick: (ward: Land, label: string) => void
  /** Null while there are only two. */
  onRemove: (() => void) | null
  onClose: () => void
}) {
  const t = useTranslations('Meeting.picker')
  const tPicker = useTranslations('GamesMap.area.picker')
  const tArea = useTranslations('GamesMap.area')
  const tProvinces = useTranslations('SeoPages.provinces')
  const locale = useLocale()
  const dialog = useRef<HTMLDialogElement>(null)
  const [provinces, setProvinces] = useState<AreaTile[]>([])
  const [units, setUnits] = useState<AreaTile[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    void areasOf().then((list) => list && setProvinces(list))
  }, [])
  useEffect(() => {
    let here = true
    setUnits(null)
    setFailed(false)
    void areasOf(province).then((list) => here && (list ? setUnits(list) : setFailed(true)))
    return () => {
      here = false
    }
  }, [province])

  const by = useMemo(() => new Intl.Collator(locale, { numeric: true }), [locale])
  const provinceName = (id: string) =>
    tArea.has(`short.${id}` as 'short.ho-chi-minh-city')
      ? tArea(`short.${id}` as 'short.ho-chi-minh-city')
      : tProvinces(id as Parameters<typeof tProvinces>[0])
  const label = (a: AreaTile) => tArea(`kind.${a.kind as 'ward'}`, { name: a.name })
  // Without an outline there is no place on the map to set out from.
  const wards = useMemo(
    () => (units ?? []).flatMap((a) => drawn(a) ?? []).sort((a, b) => by.compare(a.name, b.name)),
    [units, by],
  )
  const text = fold(q)
  const found = text ? wards.filter((a) => fold(label(a)).includes(text)) : wards
  const listed = all || text ? found : found.slice(0, PAGE)
  const close = () => dialog.current?.close()

  return (
    <dialog
      ref={dialog}
      aria-labelledby="ward-picker"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
      className="area-picker"
    >
      <div className="area-picker-body">
        <div className="area-picker-top">
          <h2 id="ward-picker">{t('title')}</h2>
          <button type="button" onClick={close} aria-label={tPicker('close')}>
            <Icon name="close" />
          </button>
        </div>
        <label className="picker-field">
          {t('name')}
          <input
            value={name}
            maxLength={NAME_MAX}
            placeholder={fallback}
            autoComplete="off"
            onChange={(e) => onName(e.target.value)}
            className="field"
          />
        </label>
        <label className="picker-field">
          {tPicker('province')}
          <select
            value={province}
            onChange={(e) => {
              setQ('')
              setAll(false)
              onProvince(e.target.value)
            }}
            className="field"
          >
            {(provinces.length ? provinces.map((p) => p.provinceId as string) : [province])
              .map((id) => ({ id, name: provinceName(id) }))
              .sort((a, b) => by.compare(a.name, b.name))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <label className="area-search">
          <Icon name="search" className="size-5" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tPicker('search')}
            aria-label={tPicker('search')}
            autoComplete="off"
          />
        </label>
        <p role="status" className={found.length ? 'sr-only' : undefined}>
          {failed
            ? tPicker('failed')
            : !units
              ? tPicker('loading')
              : wards.length === 0
                ? t('noOutlines')
                : found.length === 0
                  ? tPicker('none')
                  : ''}
        </p>
        <ul className="area-tiles">
          {listed.map((a) => (
            <li key={a.code}>
              <button
                type="button"
                aria-label={label(a)}
                aria-pressed={a.code === chosen}
                onClick={() => {
                  onPick(a, label(a))
                  close()
                }}
              >
                <AreaMark mark={a.mark} />
                <span>{a.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {listed.length < found.length && (
          <button type="button" className="btn btn-secondary w-full" onClick={() => setAll(true)}>
            {tPicker('more', { count: found.length })}
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            className="btn btn-secondary w-full"
            onClick={() => {
              close()
              onRemove()
            }}
          >
            {t('remove', { name: name.trim() || fallback })}
          </button>
        )}
      </div>
    </dialog>
  )
}
