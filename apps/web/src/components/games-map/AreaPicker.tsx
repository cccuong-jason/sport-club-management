'use client'

import type { AreaOutline } from '@scm/contract'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { areasWithGamesAction } from '@/app/[locale]/(main)/games/deck-actions'
import { Icon } from '@/components/icons/Icon'
import { areasOf, fold, type AreaTile } from '@/lib/area-outline'
import type { LatLng } from '@/lib/map-box'
import { AreaMark } from './AreaMark'
import type { DeckQuery } from './Deck'

/*
 * Choosing an area by its real shape (ADR 0067), in a native modal dialog: the province on top, then
 * its wards and communes, those with games first. The tiles are links the map island follows
 * (`data-nav="area"`), so they open in a new tab like any other.
 */

export type ChosenArea = Pick<AreaOutline, 'code' | 'version' | 'kind' | 'provinceId' | 'frame'> & {
  /** "Ward Phu Nhuan" in the reader's words. */
  label: string
  /** Where a way starts without a position. */
  centre: LatLng | null
}

/** Where the picker opens with nothing chosen. */
const FIRST = 'ho-chi-minh-city'
/** The cities run by the state; the other 28 are provinces. */
const CITIES = ['ho-chi-minh-city', 'ha-noi', 'da-nang', 'hai-phong', 'can-tho', 'hue']
/** Tiles drawn before somebody asks for more: a province has up to 168. */
const PAGE = 30

export default function AreaPicker({
  area,
  query,
  onClose,
}: {
  area: ChosenArea | null
  query: DeckQuery & { sport: string | null }
  onClose: () => void
}) {
  const t = useTranslations('GamesMap.area.picker')
  const tArea = useTranslations('GamesMap.area')
  const tProvinces = useTranslations('SeoPages.provinces')
  const locale = useLocale()
  const dialog = useRef<HTMLDialogElement>(null)
  const [province, setProvince] = useState<string>(area?.provinceId ?? FIRST)
  // Picking the province first, then a ward of it.
  const [step, setStep] = useState<'wards' | 'provinces'>('wards')
  const [provinces, setProvinces] = useState<AreaTile[] | null>(null)
  const [units, setUnits] = useState<AreaTile[] | null>(null)
  const [busy, setBusy] = useState<ReadonlyMap<string, number>>(new Map())
  const [failed, setFailed] = useState(false)
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    void areasOf().then((list) => (list?.length ? setProvinces(list) : setFailed(true)))
  }, [])
  const { day, for: who, level, sport } = query
  useEffect(() => {
    let here = true
    setUnits(null)
    setBusy(new Map())
    setAll(false)
    setFailed(false)
    void areasOf(province).then((list) => here && (list ? setUnits(list) : setFailed(true)))
    // Which have games is an extra: without it every ward is still there to pick.
    void areasWithGamesAction({ province, day, for: who, level, sport }).then(
      (list) => here && setBusy(new Map(list.map((a) => [a.code, a.count]))),
      () => {},
    )
    return () => {
      here = false
    }
  }, [province, day, who, level, sport])

  const provinceName = (id: string) =>
    tArea.has(`short.${id}` as 'short.ho-chi-minh-city')
      ? tArea(`short.${id}` as 'short.ho-chi-minh-city')
      : tProvinces(id as Parameters<typeof tProvinces>[0])
  const nameOf = (a: AreaTile) => (a.kind === 'province' ? provinceName(a.provinceId) : a.name)
  const labelOf = (a: AreaTile) =>
    a.kind === 'province' ? nameOf(a) : tArea(`kind.${a.kind}`, { name: a.name })

  const choosing = step === 'provinces'
  const sorted = useMemo(() => {
    const by = new Intl.Collator(locale, { numeric: true })
    const name = choosing ? nameOf : (a: AreaTile) => a.name
    return [...((choosing ? provinces : units) ?? [])].sort((a, b) => by.compare(name(a), name(b)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- names follow the locale
  }, [choosing, provinces, units, locale])
  const text = fold(q)
  const found = text ? sorted.filter((a) => fold(labelOf(a)).includes(text)) : null
  const withGames = sorted
    .filter((a) => busy.has(a.code))
    .sort((a, b) => busy.get(b.code)! - busy.get(a.code)!)
  const others = sorted.filter((a) => !busy.has(a.code))
  const mine = provinces?.find((p) => p.provinceId === province)

  const href = (code: string) => {
    const to = new URLSearchParams({ area: code })
    if (sport) to.set('sport', sport)
    if (day) to.set('day', day)
    if (who === 'me' || who === 'team') to.set('for', who)
    if (level) to.set('level', String(level))
    return `?${to}`
  }
  const close = () => dialog.current?.close()
  const tile = (a: AreaTile) => {
    const inside = (
      <>
        <AreaMark mark={a.mark} />
        <span>{nameOf(a)}</span>
      </>
    )
    if (a.kind === 'province')
      return (
        <li key={a.code}>
          <button
            type="button"
            aria-pressed={a.provinceId === province}
            onClick={() => {
              setProvince(a.provinceId)
              setStep('wards')
              setQ('')
            }}
          >
            {inside}
          </button>
        </li>
      )
    const count = busy.get(a.code)
    return (
      <li key={a.code}>
        <a
          href={href(a.code)}
          data-nav="area"
          aria-label={count ? `${labelOf(a)}, ${t('count', { count })}` : labelOf(a)}
          aria-current={a.code === area?.code ? 'true' : undefined}
          onClick={close}
        >
          {inside}
        </a>
      </li>
    )
  }
  const group = (title: string, list: AreaTile[], id: string) =>
    list.length > 0 && (
      <section aria-labelledby={id}>
        <h3 id={id}>{title}</h3>
        <ul className="area-tiles">
          {(all || found || choosing ? list : list.slice(0, PAGE)).map(tile)}
        </ul>
      </section>
    )

  return (
    <dialog
      ref={dialog}
      aria-labelledby="area-picker"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
      className="area-picker"
    >
      <div className="area-picker-body">
        <div className="area-picker-top">
          <h2 id="area-picker">{t('title')}</h2>
          <button type="button" onClick={close} aria-label={t('close')}>
            <Icon name="close" />
          </button>
        </div>
        {!choosing && (
          <button
            type="button"
            className="area-province"
            aria-label={`${t('changeProvince')}: ${provinceName(province)}`}
            onClick={() => {
              setStep('provinces')
              setQ('')
            }}
          >
            <AreaMark mark={mine?.mark ?? null} />
            <span>
              <small>{t('province')}</small>
              <b>{provinceName(province)}</b>
            </span>
          </button>
        )}
        <label className="area-search">
          <Icon name="search" className="size-5" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t(choosing ? 'searchProvince' : 'search')}
            aria-label={t(choosing ? 'searchProvince' : 'search')}
            autoComplete="off"
          />
        </label>
        <p role="status" className={sorted.length && found?.length !== 0 ? 'sr-only' : undefined}>
          {failed
            ? t('failed')
            : sorted.length === 0
              ? t('loading')
              : found?.length === 0
                ? t('none')
                : ''}
        </p>
        {found
          ? group(t('found'), found, 'area-found')
          : choosing
            ? group(t('province'), sorted, 'area-provinces')
            : [
                <div key="with">{group(t('withGames'), withGames, 'area-with')}</div>,
                <div key="rest">
                  {group(t(withGames.length ? 'others' : 'all'), others, 'area-rest')}
                </div>,
              ]}
        {!choosing && !found && !all && others.length > PAGE && (
          <button type="button" className="btn btn-secondary w-full" onClick={() => setAll(true)}>
            {t('more', { count: others.length })}
          </button>
        )}
      </div>
      {!choosing && mine && (
        <a
          href={href(mine.code)}
          data-nav="area"
          onClick={close}
          className="btn area-change area-whole"
        >
          {t(CITIES.includes(province) ? 'wholeCity' : 'wholeProvince')}
        </a>
      )}
    </dialog>
  )
}
