'use client'

import type { MeetingInput, MeetingProposal, MeetingStart, MeetingView } from '@scm/contract'
import { useLocale, useTranslations } from 'next-intl'
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent as KeyPress,
  type ReactNode,
} from 'react'
import { Icon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { Dock } from '@/components/layout/parts'
import { formatKm } from '@/lib/distance'
import { around, curve, insideOf, shapeAt, type FlatToken, type FlatWay } from '@/lib/flat-map'
import { intlLocale } from '@/lib/format'
import { boxAround, roundCoord, type LatLng } from '@/lib/map-box'
import { directionsUrl } from '@/lib/week'
import '@/styles/wards.css'
import { OsmCredit } from './OsmCredit'
import { Shirt } from './Shirt'
import { provinceBox, useLand, type Land } from './use-land'

const FlatMap = lazy(() => import('./FlatMap'))
// In one file with what the games page opens on a tap: every page's loader names each file.
const loadPicker = () =>
  import(/* webpackChunkName: "asked" */ './WardPicker').then((m) => ({ default: m.WardPicker }))
const WardPicker = lazy(loadPicker)

/*
 * A fair meeting point (ADR 0077). Each person is a shirt with a ward or a place on the map, rounded to
 * about a kilometre. Names and areas stay in this page's memory: areas go to our server in a request's
 * body for one answer, names never leave the browser. The device's position is not asked for.
 */

type Start = { at: LatLng; label: string; from: MeetingStart; ward: string | null }
type Person = { who: 1 | 2 | 3 | 4; name: string; start: Start | null }

const MAX = 4
const MIN = 2
/** As the contract's MEETING_LIMITS.decimals; the server refuses finer places. */
const DECIMALS = 2
/** A press of an arrow key moves a shirt by one step of that. */
const STEP = 0.01
/** So that a shirt on its way asks once. */
const WAIT_MS = 450

const PROBLEMS = ['ward_unplaced', 'too_far_apart', 'rate_limited'] as const
type Problem = (typeof PROBLEMS)[number] | 'failed'
/** What a group should know before it sets out; the rest is said on the venues page. */
const DOUBTS = new Set<string>(['unverified', 'possibly_closed'])
type Answer = { view: MeetingView; people: string } | Problem | null

const coarse = ({ lat, lng }: LatLng): LatLng => ({
  lat: roundCoord(lat, DECIMALS),
  lng: roundCoord(lng, DECIMALS),
})

async function ask(input: MeetingInput, signal: AbortSignal): Promise<MeetingView | Problem> {
  const res = await fetch('/api/map/meeting-points', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  })
  if (res.ok) return (await res.json()) as MeetingView
  const { code } = (await res.json().catch(() => ({}))) as { code?: string }
  return PROBLEMS.find((p) => p === code) ?? 'failed'
}

export function MeetingPlanner({
  sports,
  sport: first,
  province: firstProvince,
}: {
  /** With the picture of its ball, drawn on the server. */
  sports: readonly { id: MeetingInput['sport']; label: string; ball?: ReactNode }[]
  sport: MeetingInput['sport']
  province: string
}) {
  const t = useTranslations('Meeting')
  const tLead = useTranslations('Lead.meet')
  const tArea = useTranslations('GamesMap.area')
  const tName = useTranslations('VenueName.generated')
  const tStatus = useTranslations('Venues.status')
  const intl = intlLocale(useLocale())
  const [sport, setSport] = useState(first)
  const [people, setPeople] = useState<Person[]>([
    { who: 1, name: '', start: null },
    { who: 2, name: '', start: null },
  ])
  const [province, setProvince] = useState(firstProvince)
  // Provinces somebody has looked at stay drawn.
  const [provinces, setProvinces] = useState([firstProvince])
  const [picking, setPicking] = useState<number | null>(null)
  const [answer, setAnswer] = useState<Answer>(null)
  const [busy, setBusy] = useState(false)
  const [again, setAgain] = useState(0)
  const [which, setWhich] = useState(0)
  const [dragged, setDragged] = useState<{ who: number; at: LatLng } | null>(null)
  const [mounted, setMounted] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setMounted(true)
    // Fetched once the page stands, so it is there when somebody taps; a failure is tried again then.
    loadPicker().catch(() => undefined)
  }, [])
  const land = useLand(provinces)
  const units = useMemo(() => land.filter((a) => a.kind !== 'province'), [land])

  const nameOf = (p: Person) => p.name.trim() || t(`shirt.${p.who}`)
  const placed = people.filter((p): p is Person & { start: Start } => p.start !== null)
  const from = placed.map((p) => p.start.from)
  const key = JSON.stringify({ sport, from })
  const enough = placed.length >= MIN

  useEffect(() => {
    setDragged(null)
    if (!enough) {
      setAnswer(null)
      setBusy(false)
      return
    }
    setBusy(true)
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      ask(JSON.parse(key) as MeetingInput, ctrl.signal)
        .catch((): Problem => 'failed')
        .then((r) => {
          if (ctrl.signal.aborted) return
          setWhich(0)
          setAnswer(typeof r === 'string' ? r : { view: r, people: key })
          setBusy(false)
        })
    }, WAIT_MS)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [key, enough, again])

  // An answer is about the people it was asked for; the map never joins it to others.
  const view = answer && typeof answer !== 'string' && answer.people === key ? answer.view : null
  const problem = typeof answer === 'string' ? answer : null
  const best: MeetingProposal | undefined = view?.proposals[which]
  const tripOf = (p: Person) => {
    const i = placed.findIndex((x) => x.who === p.who)
    return i < 0 ? undefined : best?.trips[i]
  }

  const place = (who: number, start: Start | null) =>
    setPeople((all) => all.map((p) => (p.who === who ? { ...p, start } : p)))
  const at = (point: LatLng): Start => {
    const spot = coarse(point)
    const ward = shapeAt(units, spot)
    return {
      at: spot,
      from: spot,
      ward: null,
      label: ward
        ? t('near', { area: tArea(`kind.${ward.kind as 'ward'}`, { name: ward.name }) })
        : t('spot'),
    }
  }
  const inWard = (ward: Land, label: string): Start => ({
    at: insideOf(ward),
    from: { ward: ward.code },
    ward: ward.code,
    label,
  })
  const arrows = (p: Person) => (e: KeyPress) => {
    const by = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[
      e.key
    ]
    if (!by || !p.start) return
    e.preventDefault()
    e.stopPropagation()
    const from = coarse(p.start.at)
    place(p.who, at({ lat: from.lat + by[0]! * STEP, lng: from.lng + by[1]! * STEP }))
  }

  const venueName = ({ venue: v }: MeetingProposal) =>
    v.name || (v.nameLabel ? tName(v.nameLabel.key, v.nameLabel.params) : v.slug)
  const venueWard = ({ venue: v }: MeetingProposal) =>
    v.ward ? tArea(`kind.${v.ward.kind as 'ward'}`, { name: v.ward.name }) : null
  const far = (trip: MeetingProposal['trips'][number]) =>
    trip.minutes === null
      ? formatKm(trip.metres / 1000, intl)
      : t('minutes', { count: trip.minutes })
  const longest = (p: MeetingProposal) =>
    p.trips.reduce((a, b) => ((b.minutes ?? b.metres) > (a.minutes ?? a.metres) ? b : a))

  // ---- the map
  const spots = placed.map((p) => ({
    ...p,
    now: dragged?.who === p.who ? dragged.at : p.start.at,
  }))
  const ways: FlatWay[] = best
    ? spots.map((p) => ({
        points: curve(p.now, best.venue.location),
        color: `person-${p.who}` as FlatToken,
      }))
    : []
  const markers = [
    ...(view?.proposals ?? []).map((p, i) => ({
      id: `venue-${p.venue.id}`,
      at: p.venue.location,
      node: (
        <button
          type="button"
          className="court-mark"
          aria-pressed={i === which}
          aria-label={venueName(p)}
          onClick={() => setWhich(i)}
        >
          <svg viewBox="0 0 58 40" aria-hidden focusable="false">
            <rect width="58" height="40" rx="7" />
            <rect x="4" y="4" width="50" height="32" rx="3" />
            <path d="M29 4v32M35 20a6 6 0 1 1-12 0a6 6 0 1 1 12 0" />
          </svg>
        </button>
      ),
    })),
    ...spots.map((p) => ({
      id: `person-${p.who}`,
      at: p.now,
      onDrag: (to: LatLng) => setDragged({ who: p.who, at: to }),
      onDrop: (to: LatLng) => {
        setDragged(null)
        place(p.who, at(to))
      },
      node: (
        <button
          type="button"
          className="shirt-mark"
          aria-label={t('move', { name: nameOf(p), area: p.start.label })}
          onClick={() => setPicking(p.who)}
          onKeyDown={arrows(p)}
        >
          <Shirt who={p.who} />
          <b>{nameOf(p)}</b>
        </button>
      ),
    })),
  ]
  // One person alone says little about where to look; the picked province does until then.
  const look =
    placed.length > 1
      ? around([
          ...placed.map((p) => boxAround(p.start.at, 0.004)),
          ...(best ? [boxAround(best.venue.location, 0.004)] : []),
        ])
      : provinceBox(province, land)
  const viewKey =
    placed.length > 1 ? `${key}:${best?.venue.id ?? ''}` : `${province}:${JSON.stringify(look)}`

  const words = problem
    ? t(`problem.${problem}`, { sport: sports.find((s) => s.id === sport)!.label })
    : busy
      ? t('working')
      : view && view.proposals.length === 0
        ? t('none', { sport: sports.find((s) => s.id === sport)!.label })
        : null
  const add = () => {
    const free = ([1, 2, 3, 4] as const).find((n) => !people.some((p) => p.who === n))
    if (!free) return
    setPeople((all) => [...all, { who: free, name: '', start: null }])
    setPicking(free)
  }
  const chosen = people.find((p) => p.who === picking)
  const games = () => {
    const b = boxAround(best!.venue.location, 0.008)
    const box = [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')
    return `/games?box=${box}&sport=${sport}`
  }

  const farthest = best && longest(best)
  // Who still has no place; with everybody placed and no venue, somebody has to choose again.
  const next = people.find((p) => !p.start) ?? people.at(-1)!
  const canRetry = problem === 'failed' || problem === 'rate_limited'
  const others = (view?.proposals ?? []).flatMap((p, i) => (i === which ? [] : [{ p, i }]))

  return (
    <div className="meet">
      <section aria-label={t('mapLabel')} className="meet-map ward-map">
        <div className="map-bar">
          <Link href="/games/mine/map" className="map-back">
            <Icon name="back" />
            <span className="sr-only">{t('back')}</span>
          </Link>
          <h1>{t('title')}</h1>
          <label className="meet-sport">
            <span className="sr-only">{t('sport')}</span>
            {sports.find((s) => s.id === sport)?.ball}
            <select value={sport} onChange={(e) => setSport(e.target.value as typeof sport)}>
              {sports.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <Icon name="down" />
          </label>
        </div>
        {mounted && !failed && look && (
          <Suspense fallback={null}>
            <FlatMap
              label={t('mapLabel')}
              land={land}
              ways={ways}
              markers={markers}
              view={{ key: viewKey, box: look }}
              padding={{ top: 100, right: 52, bottom: 64, left: 44 }}
              onPick={(point) => {
                const next = people.find((p) => !p.start)
                if (next) place(next.who, at(point))
              }}
              onFailed={() => setFailed(true)}
            />
          </Suspense>
        )}
        <OsmCredit />
      </section>
      <div className="meet-side">
        <section aria-labelledby="meet-result" className="panel meet-card">
          <div className="meet-head">
            <h2 id="meet-result">{best ? venueName(best) : t('start')}</h2>
            {best && venueWard(best) && <p className="panel-note">{venueWard(best)}</p>}
            {farthest && (
              <p className="lead">
                {farthest.minutes === null
                  ? tLead('resultKm', { far: far(farthest), venue: venueName(best) })
                  : tLead('result', { minutes: farthest.minutes, venue: venueName(best) })}
              </p>
            )}
            {best && DOUBTS.has(best.venue.status) && (
              <p className="panel-say">{tStatus(best.venue.status)}</p>
            )}
            {!best && !words && <p className="lead">{tLead('lead')}</p>}
            <p role="status" className={words ? 'lead' : 'sr-only'}>
              {words}
            </p>
          </div>
          <ul className="meet-people">
            {people.map((p) => {
              const trip = tripOf(p)
              return (
                <li key={p.who}>
                  <button type="button" onClick={() => setPicking(p.who)}>
                    <Shirt who={p.who} />
                    <span>
                      <b>{nameOf(p)}</b>
                      {p.start?.label ?? t('choose')}
                    </span>
                    {trip && <span className="ward-fact">{far(trip)}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="meet-more">
            {people.length < MAX && (
              <button type="button" className="btn btn-small btn-secondary" onClick={add}>
                <Icon name="plus" className="size-5" />
                {t('add')}
              </button>
            )}
            {best && best.openGames > 0 && (
              <Link href={games()} className="btn btn-small btn-secondary">
                {t('open', { count: best.openGames })}
              </Link>
            )}
          </div>
          {others.length > 0 && (
            <>
              <h3 className="panel-title">{t('others', { count: String(others.length) })}</h3>
              <p className="panel-say">{tLead('othersNote', { count: String(others.length) })}</p>
              <ul className="meet-others">
                {others.map(({ p, i }) => (
                  <li key={p.venue.id}>
                    <button type="button" onClick={() => setWhich(i)}>
                      <b>{venueName(p)}</b>
                      <span>{t('longest', { far: far(longest(p)) })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="meet-small">
            {best ? (
              view!.by === 'route' && <span>{t('byRoute')} </span>
            ) : (
              <span>{tLead('tapMap')} </span>
            )}
            <span>{t('private')}</span>
          </p>
        </section>
        <Dock label={t('next')}>
          {best ? (
            <>
              <a
                href={directionsUrl(best.venue.location)}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary meet-way"
              >
                <Icon name="directions" className="size-5" />
                <span className="max-lg:sr-only">{t('directions')}</span>
              </a>
              <Link
                href={`/games/new?venue=${best.venue.id}&sport=${sport}`}
                className="btn btn-primary"
              >
                {t('create')}
              </Link>
            </>
          ) : canRetry ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAgain((n) => n + 1)}
            >
              {t('retry')}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => setPicking(next.who)}
            >
              {busy ? t('working') : t('choose')}
            </button>
          )}
        </Dock>
      </div>
      {chosen && (
        <Suspense fallback={null}>
          <WardPicker
            name={chosen.name}
            fallback={t(`shirt.${chosen.who}`)}
            province={province}
            chosen={chosen.start?.ward ?? null}
            onName={(name) =>
              setPeople((all) => all.map((p) => (p.who === chosen.who ? { ...p, name } : p)))
            }
            onProvince={(id) => {
              setProvince(id)
              setProvinces((all) => (all.includes(id) ? all : [...all, id]))
            }}
            onPick={(ward, label) => place(chosen.who, inWard(ward, label))}
            onRemove={
              people.length > MIN
                ? () => setPeople((all) => all.filter((p) => p.who !== chosen.who))
                : null
            }
            onClose={() => setPicking(null)}
          />
        </Suspense>
      )}
    </div>
  )
}
