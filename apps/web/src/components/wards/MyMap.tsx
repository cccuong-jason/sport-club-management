'use client'

import type { AreaOutline } from '@scm/contract'
import { useLocale, useTranslations } from 'next-intl'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { playedGamesAction, type PlayedRow } from '@/app/[locale]/(main)/games/mine/map/actions'
import { AreaMark } from '@/components/games-map/AreaMark'
import { Icon } from '@/components/icons/Icon'
import { Panel, StatRow } from '@/components/layout/parts'
import { SportBall } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { around, drawn, insideOf, shapeAt, stepOf, type FlatLand } from '@/lib/flat-map'
import { intlLocale } from '@/lib/format'
import '@/styles/wards.css'
import { OsmCredit } from './OsmCredit'
import { provinceBox, useLand } from './use-land'

const FlatMap = lazy(() => import('./FlatMap'))

/*
 * "My map" (ADR 0077): the wards somebody played in, filled, and the same wards as a list. The list is
 * the control for a keyboard and a screen reader; the map does nothing the list does not.
 */

export type PlayedWard = Pick<AreaOutline, 'code' | 'provinceId' | 'frame' | 'mark'> & {
  games: number
  label: string
  province: string
}
/** The games at a place nobody can tell the ward of. */
const NONE = 'none'
/** From this many games on, a ward says how many on the map too. */
const COUNTED = 4

type Games = { rows: PlayedRow[]; more: boolean } | 'loading' | 'failed'

export function MyMap({
  wards,
  games,
  withoutWard,
  home,
  kind,
}: {
  wards: readonly PlayedWard[]
  games: number
  withoutWard: number
  home: string
  kind: 'ward' | 'commune' | 'other'
}) {
  const t = useTranslations('MyMap')
  const intl = intlLocale(useLocale())
  const [open, setOpen] = useState<string | null>(null)
  const [list, setList] = useState<Games>('loading')
  const [failed, setFailed] = useState(false)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const asked = useRef(0)

  const provinces = useMemo(
    () => [...new Set([home, ...wards.map((w) => w.provinceId)])],
    [home, wards],
  )
  const land = useLand(provinces)
  const filled = useMemo(() => wards.flatMap((w) => drawn(w) ?? []), [wards])
  const shown = useMemo<FlatLand[]>(() => {
    const mine = new Set(filled.map((w) => w.code))
    return [
      ...land.filter((a) => !mine.has(a.code)),
      // The chosen one last: its border lies over its neighbours'.
      ...filled
        .map((w) => ({ ...w, step: stepOf(w.games), chosen: w.code === open }))
        .sort((a, b) => Number(a.chosen) - Number(b.chosen)),
    ]
  }, [land, filled, open])
  const markers = useMemo(
    () =>
      filled
        .filter((w) => w.games >= COUNTED || w.code === open)
        .map((w) => ({
          id: w.code,
          at: insideOf(w),
          node: (
            <span aria-hidden className="ward-count" data-step={stepOf(w.games)}>
              {w.games.toLocaleString(intl)}
            </span>
          ),
        })),
    [filled, open, intl],
  )

  const atHome = around(filled.filter((w) => w.provinceId === home).map((w) => w.frame))
  const wholeHome = provinceBox(home, land)
  const chosen = filled.find((w) => w.code === open)
  // A ward in the home province is in view already; one elsewhere is looked at.
  const view =
    chosen && chosen.provinceId !== home
      ? { key: chosen.code, box: chosen.frame }
      : atHome
        ? { key: 'home', box: atHome }
        : wholeHome && { key: `whole:${home}`, box: wholeHome }

  const show = (code: string) => {
    const next = open === code ? null : code
    setOpen(next)
    if (!next) return
    setList('loading')
    const n = ++asked.current
    playedGamesAction(next).then(
      (r) => n === asked.current && setList(r ?? 'failed'),
      () => n === asked.current && setList('failed'),
    )
  }
  const pick = (at: { lat: number; lng: number }) => {
    const ward = shapeAt(filled, at)
    if (!ward) return
    if (ward.code !== open) show(ward.code)
    document.getElementById(`ward-${ward.code}`)?.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
  }

  const row = (code: string, label: string, count: number, ward?: PlayedWard) => (
    <li key={code} id={`ward-${code}`}>
      <button
        type="button"
        aria-expanded={open === code}
        aria-controls={open === code ? 'ward-games' : undefined}
        onClick={() => show(code)}
      >
        <span className="ward-shape" data-step={ward ? stepOf(count) : undefined}>
          {ward ? <AreaMark mark={ward.mark} /> : <Icon name="place" />}
        </span>
        <b>{label}</b>
        <span className="ward-fact">{t('games', { count })}</span>
      </button>
      {open === code && (
        <div id="ward-games">
          <p role="status" className={typeof list === 'string' ? undefined : 'sr-only'}>
            {typeof list === 'string' ? t(list) : ''}
          </p>
          {typeof list !== 'string' && (
            <>
              <ul>
                {list.rows.map((g) => {
                  const inside = (
                    <>
                      <SportBall sport={g.sport} size={36} />
                      <span>
                        <b>{g.venue}</b>
                        {g.sportName}
                      </span>
                      <span className="ward-fact">{g.date}</span>
                    </>
                  )
                  return (
                    <li key={g.key}>
                      {g.href ? <Link href={g.href}>{inside}</Link> : <div>{inside}</div>}
                    </li>
                  )
                })}
              </ul>
              {list.more && <p>{t('more', { count: list.rows.length })}</p>}
            </>
          )}
        </div>
      )}
    </li>
  )

  const groups = provinces.flatMap((id) => {
    const own = wards.filter((w) => w.provinceId === id)
    return own.length ? [{ id, name: own[0]!.province, own }] : []
  })
  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t(games > 0 ? 'title' : 'emptyTitle')}</h1>
      </div>
      <div className="panels ward-page">
        <Panel flush className="ward-panel">
          <div className="ward-map">
            {mounted && !failed && view && (
              <Suspense fallback={null}>
                <FlatMap
                  label={t('mapLabel')}
                  land={shown}
                  markers={markers}
                  view={view}
                  padding={{ top: 40, right: 60, bottom: 40, left: 40 }}
                  onPick={pick}
                  onFailed={() => setFailed(true)}
                />
              </Suspense>
            )}
            <OsmCredit />
          </div>
          <div className="panel-in">
            {games > 0 ? (
              <>
                <StatRow
                  label={t('title')}
                  stats={[
                    ...(wards.length > 0
                      ? [
                          {
                            label: t('wards', { count: wards.length, kind }),
                            value: wards.length.toLocaleString(intl),
                          },
                        ]
                      : []),
                    { label: t('played', { count: games }), value: games.toLocaleString(intl) },
                  ]}
                />
                <p className="ward-note">{t('private')}</p>
              </>
            ) : (
              <>
                <p>{t('emptyBody')}</p>
                <Link href="/games" className="btn btn-primary">
                  {t('findGame')}
                </Link>
              </>
            )}
          </div>
        </Panel>
        {games > 0 && (
          <div className="panels">
            {groups.map((g) => (
              <Panel key={g.id} id={`in-${g.id}`} title={g.name}>
                <ul className="ward-list">{g.own.map((w) => row(w.code, w.label, w.games, w))}</ul>
              </Panel>
            ))}
            {withoutWard > 0 && (
              <Panel id="without-ward" title={t('without')}>
                <p className="panel-note">{t('withoutBody')}</p>
                <ul className="ward-list">{row(NONE, t('withoutRow'), withoutWard)}</ul>
              </Panel>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
