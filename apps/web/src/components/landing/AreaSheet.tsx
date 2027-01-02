import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  areasOf,
  fold,
  middleOfFrame,
  searchAreas,
  type AreaFound,
  type AreaTile,
} from '@/lib/area-outline'
import { fill, type AreaView, type ProvinceView } from './view'

/*
 * Where to play (ADR 0095; styles/landing/areas.css): a province, then a ward or commune of it, or either by name. Loaded when
 * the question is opened; until then, and without JavaScript, the provinces stand there as links. One text field
 * steers the list (an ARIA combobox): the arrows move in it, right and Enter open a province, left goes back.
 */

export type AreaSheetProps = {
  locale: string
  provinces: readonly ProvinceView[]
  /** The code of the chosen area. */
  chosen: string | null
  /** The province to open at. */
  home: string
  /** Around the visitor instead. */
  near: boolean
  /** Games by area, for the other choices, and whether that is all of them. */
  counts: ReadonlyMap<string, number>
  whole: boolean
  onArea: (area: AreaView) => void
  ui: Record<
    | 'everywhere'
    | 'areaSearch'
    | 'areaProvinces'
    | 'areaWards'
    | 'areaFound'
    | 'areaBack'
    | 'areaFormer'
    | 'areaNone'
    | 'areaLoading'
    | 'areaFailed'
    | 'areaCountOne'
    | 'areaCount'
    | 'ward'
    | 'commune'
    | 'special_zone',
    string
  >
}

type Option = { id: string; label: string; sub?: string | null; on: boolean; choose: () => void }

/** Long enough after the last letter to ask the server. */
const PAUSE = 180

export default function AreaSheet(props: AreaSheetProps) {
  const { locale, provinces, chosen, counts, whole, ui } = props
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<ProvinceView>(
    () => provinces.find((p) => p.province === props.home) ?? provinces[0]!,
  )
  const [step, setStep] = useState<'provinces' | 'wards'>('provinces')
  const [units, setUnits] = useState<AreaTile[] | 'failed' | null>(null)
  const [text, setText] = useState('')
  const [found, setFound] = useState<AreaFound[] | null>(null)
  const [active, setActive] = useState(0)
  const by = useMemo(() => new Intl.Collator(locale, { numeric: true }), [locale])
  const q = text.trim()
  // Once a search, so that it asks once; the soonest games are enough to sort by.
  const withGames = useMemo(() => [...counts.keys()].slice(0, 200), [counts])

  useEffect(() => {
    let here = true
    setUnits(null)
    void areasOf(open.province).then((all) => here && setUnits(all ?? 'failed'))
    return () => {
      here = false
    }
  }, [open.province])

  // The provinces answer at once, the wards after a pause; an answer to an older text is dropped.
  useEffect(() => {
    setFound(null)
    if (!q) return
    let here = true
    const timer = setTimeout(
      () =>
        void searchAreas(q, open.province, withGames).then((all) => here && setFound(all ?? [])),
      PAUSE,
    )
    return () => {
      here = false
      clearTimeout(timer)
    }
  }, [q, open.province, withGames])

  // With a mouse the field is ready to type in; on a phone the keyboard would cover the list.
  useEffect(() => {
    const part = root.current?.closest('details')
    const focus = () => {
      if (!part?.open) return
      setStep('provinces')
      setText('')
      setActive(0)
      if (matchMedia('(pointer: fine)').matches) input.current?.focus({ preventScroll: true })
    }
    focus()
    part?.addEventListener('toggle', focus)
    return () => part?.removeEventListener('toggle', focus)
  }, [])

  const count = (code: string) => counts.get(code) ?? 0
  const games = (code: string) => {
    const n = count(code)
    if (n === 0) return null
    return n === 1 && whole ? ui.areaCountOne : fill(ui.areaCount, { count: whole ? n : `${n}+` })
  }
  /** Those with games first, then by name. */
  const sorted = <A,>(all: readonly A[], code: (a: A) => string, name: (a: A) => string) =>
    [...all].sort((a, b) => count(code(b)) - count(code(a)) || by.compare(name(a), name(b)))

  const openProvince = (p: ProvinceView) => {
    setOpen(p)
    setStep('wards')
    setText('')
    setActive(0)
  }
  const unitLabel = (a: Pick<AreaTile, 'kind' | 'name'>) =>
    fill(ui[a.kind as 'ward'], { name: a.name })
  const provinceOption = (p: ProvinceView, former?: string | null): Option => ({
    id: p.id,
    label: p.label,
    sub: former && fill(ui.areaFormer, { name: former }),
    on: p.id === open.id && !former && !q,
    choose: () => openProvince(p),
  })
  const inFound = (a: AreaFound): Option | [] => {
    const p = provinces.find((x) => x.province === a.provinceId)
    if (!p) return []
    if (a.kind === 'province') return provinceOption(p, a.former)
    return {
      id: a.code,
      label: unitLabel(a),
      sub: [a.former && fill(ui.areaFormer, { name: a.former }), p.label]
        .filter(Boolean)
        .join(', '),
      on: a.code === chosen,
      // Its place comes with its province's list; without that, the province's.
      choose: () =>
        void areasOf(a.provinceId).then((all) => {
          const frame = all?.find((u) => u.code === a.code)?.frame ?? null
          const at = frame ? middleOfFrame(frame) : { lat: p.lat, lng: p.lng }
          props.onArea({
            id: a.code,
            city: p.city,
            label: unitLabel(a),
            province: p.province,
            ...at,
          })
        }),
    }
  }

  const provinceList = sorted(
    provinces,
    (p) => p.id,
    (p) => p.label,
  ).map((p) => provinceOption(p))
  const wardList: Option[] = Array.isArray(units)
    ? [
        {
          id: open.id,
          label: fill(ui.everywhere, { city: open.label }),
          on: chosen === open.id && !props.near,
          choose: () => props.onArea(open),
        },
        ...sorted(
          units,
          (a) => a.code,
          (a) => a.name,
        ).map((a): Option => ({
          id: a.code,
          label: unitLabel(a),
          on: a.code === chosen,
          choose: () =>
            props.onArea({
              id: a.code,
              city: open.city,
              label: unitLabel(a),
              province: open.province,
              ...middleOfFrame(a.frame),
            }),
        })),
      ]
    : []
  const foundList: Option[] = found
    ? found.flatMap(inFound)
    : provinceList.filter((p) => fold(p.label).includes(fold(q)))
  const shown = q ? 'found' : step
  const options = { found: foundList, provinces: provinceList, wards: wardList }[shown]
  const at = Math.min(active, options.length - 1)

  useEffect(() => {
    list.current
      ?.querySelector('[data-active]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [at, shown])

  const move = (e: React.KeyboardEvent) => {
    const to = {
      ArrowDown: () => setActive(Math.min(options.length - 1, at + 1)),
      ArrowUp: () => setActive(Math.max(0, at - 1)),
      Enter: () => options[at]?.choose(),
      ...(shown === 'provinces' && { ArrowRight: () => options[at]?.choose() }),
      ...(shown === 'wards' && { ArrowLeft: back }),
    }[e.key]
    if (!to) return
    e.preventDefault()
    to()
  }
  function back() {
    setStep('provinces')
    setActive(
      Math.max(
        0,
        provinceList.findIndex((p) => p.id === open.id),
      ),
    )
  }

  const status = q
    ? found === null
      ? foundList.length
        ? ''
        : ui.areaLoading
      : foundList.length === 0
        ? ui.areaNone
        : ''
    : units === 'failed'
      ? ui.areaFailed
      : ''
  const box = (name: 'found' | 'provinces' | 'wards', title: string, all: readonly Option[]) => (
    <ul
      id={`${id}-${name}`}
      role="listbox"
      aria-label={title}
      data-list={name}
      // Side by side each list is a stop of its own, and obeys the same keys.
      tabIndex={0}
      aria-activedescendant={
        name === shown && options[at] ? `${id}-${name}-${options[at].id}` : undefined
      }
      onFocus={() => {
        if (name === shown || name === 'found') return
        if (name === 'provinces') back()
        else {
          setStep(name)
          setActive(0)
        }
      }}
      onKeyDown={move}
    >
      {all.map((o, i) => {
        const now = name === shown && i === at
        return (
          <li
            key={o.id}
            id={`${id}-${name}-${o.id}`}
            role="option"
            aria-selected={o.on}
            data-active={now || undefined}
            // The field keeps the focus, and with it the arrows.
            onMouseDown={(e) => e.preventDefault()}
            onClick={o.choose}
          >
            <span>
              {o.label}
              {o.sub && <small>{o.sub}</small>}
            </span>{' '}
            {games(o.id) && <em>{games(o.id)}</em>}
          </li>
        )
      })}
    </ul>
  )

  return (
    <div ref={root} className="lp-areas" data-shown={shown}>
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-expanded
        aria-autocomplete="list"
        aria-controls={`${id}-${shown}`}
        aria-activedescendant={options[at] && `${id}-${shown}-${options[at].id}`}
        aria-label={ui.areaSearch}
        placeholder={ui.areaSearch}
        autoComplete="off"
        enterKeyHint="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setActive(0)
        }}
        onKeyDown={move}
      />
      <p role="status">{status}</p>
      {shown === 'wards' && (
        <button type="button" onClick={back}>
          <i aria-hidden /> {ui.areaBack}
        </button>
      )}
      <div ref={list}>
        {q ? (
          box('found', ui.areaFound, foundList)
        ) : (
          <>
            {box('provinces', ui.areaProvinces, provinceList)}
            {box('wards', `${ui.areaWards}, ${open.label}`, wardList)}
          </>
        )}
      </div>
    </div>
  )
}
