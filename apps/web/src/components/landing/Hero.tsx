/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
'use client'

import { Fragment, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { LevelForce } from '@/components/play/LevelForce'
import {
  datesOf,
  FINDER_SPORTS,
  firstDays,
  isWeekend,
  LEVELS,
  sameDays,
  type Choices,
  type CityId,
} from '@/lib/finder'
import { ballPicture } from './art'
import type { AreaSheetProps } from './AreaSheet'
import type { DaySheetProps } from './DaySheet'
import { Room } from './Scene'
import { useChange, useEffects } from './use-effects'
import { plain, type Link } from './use-finder'
import { fill, type AreaView, type DayView, type ProvinceView } from './view'

/*
 * The landing's first section (ADR 0081; styles/landing/room.css, motion in effects/room.ts): the promise in
 * a changing room, and a bar with four questions. Every answer is a link, so it works without JavaScript.
 */

export type HeroWords = Record<
  | 'partSport'
  | 'partDay'
  | 'partArea'
  | 'partLevel'
  | 'allSports'
  | 'allDays'
  | 'allLevel'
  | 'weekend'
  | 'manyDays'
  | 'chosen'
  | 'dayFree'
  | 'dayBusy'
  | 'previousMonth'
  | 'nextMonth'
  | 'done'
  | 'search'
  | 'nearMe'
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
  | 'special_zone'
  | 'asking'
  | 'denied'
  | 'unavailable',
  string
>

export type HeroProps = {
  locale: string
  title: string
  lead: string
  /** The product's numbers, drawn by the server (ADR 0085). */
  board?: ReactNode
  choices: Choices
  /** The city shown and every city, for an older link; the areas that have a name here; every province. */
  city: CityId
  cities: readonly { id: CityId; label: string }[]
  areas: readonly AreaView[]
  provinces: readonly ProvinceView[]
  /** Games by area, for the other choices, and whether that is all of them. */
  counts: ReadonlyMap<string, number>
  whole: boolean
  onArea: (area: AreaView) => void
  sports: Record<string, string>
  levels: Record<string, string>
  /** Every day that can be picked, today first. */
  days: readonly DayView[]
  /** How many of them stand here as links, until the calendar is there. */
  week: number
  /** Days that have a game for the other choices, and how far that is known. */
  busy: ReadonlyMap<string, string>
  known: (day: string) => boolean
  near: boolean
  note: ReactNode
  /** Asks for the position; null until JavaScript runs. */
  onNear: (() => void) | null
  link: Link
  onDays: (days: string[]) => void
  /** The answer, for somebody without JavaScript; `onSearch` goes there. */
  answer: string
  onSearch: () => void
  ui: HeroWords
}

/** Three balls for every sport. */
const ANY_SPORT = ['tennis', 'basketball', 'football']
const PICTURE = { day: '/states/day-small.v1.webp', area: '/states/place-small.v1.webp' }

const closeQuestions = (section: HTMLElement | null, focus = false) =>
  section?.querySelectorAll<HTMLDetailsElement>('.lp-part[open]').forEach((part) => {
    part.open = false
    if (focus) part.querySelector('summary')?.focus({ preventScroll: true })
  })

export function Hero(props: HeroProps) {
  const { choices, city, areas, sports, link, note, ui } = props
  const section = useRef<HTMLElement>(null)
  const { current: effects } = useEffects(section, () =>
    import('./effects/room').then((m) => m.startRoom),
  )
  useChange(choices.sport, () => effects.current?.sport(choices.sport))
  useChange(choices.days.join(), () => effects.current?.day())
  useChange([choices.area, choices.level, city, props.near].join(), () => effects.current?.nudge())
  const [Calendar, setCalendar] = useState<ComponentType<DaySheetProps> | null>(null)
  // The week's links stay when it does not come.
  const loadCalendar = () =>
    void import('./DaySheet').then(
      (m) => setCalendar(() => m.default),
      () => {},
    )

  const [Areas, setAreas] = useState<ComponentType<AreaSheetProps> | null>(null)
  const loadAreas = () =>
    void import('./AreaSheet').then(
      (m) => setAreas(() => m.default),
      () => {},
    )
  const load: Record<string, (() => void) | undefined> = { day: loadCalendar, area: loadAreas }

  useEffect(() => {
    const press = (e: PointerEvent) => {
      const on = e.target as Element
      // Beside a sheet at the lower edge of a phone its own shade is pressed.
      const shade = on.matches('.lp-pop') && e.clientY < on.getBoundingClientRect().top
      if (shade || !on.closest('.lp-bar')) closeQuestions(section.current)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && closeQuestions(section.current, true)
    addEventListener('pointerdown', press)
    addEventListener('keydown', key)
    return () => {
      removeEventListener('pointerdown', press)
      removeEventListener('keydown', key)
    }
  }, [])

  const done = () => closeQuestions(section.current, true)
  // Found in this city: nothing more to ask.
  useChange(props.near, () => props.near && !note && done())

  const mark = (on: boolean) => on && <span className="sr-only"> ({ui.chosen})</span>
  const cityName = props.cities.find((c) => c.id === city)!.label
  const area = areas.find((a) => a.id === choices.area) ?? null
  // An older link says a city: its province.
  const here = area?.id ?? props.provinces.find((p) => p.province === city)?.id ?? null
  const first = props.days.find((d) => d.key === choices.days[0])
  const dayText = !first
    ? ui.allDays
    : choices.days.length === 1
      ? first.short
      : isWeekend(choices.days)
        ? ui.weekend
        : (datesOf(choices.days).text ?? fill(ui.manyDays, { count: choices.days.length }))

  const quick = (
    <div className="lp-quick">
      <a {...link({ days: [] }, !first, { done })}>
        {ui.allDays}
        {mark(!first)}
      </a>
      {firstDays(props.days.map((d) => d.key)).map((days, i) => {
        const on = sameDays(days, choices.days)
        return (
          <a key={i} {...link({ days }, on, { done })}>
            {days.length > 1 ? ui.weekend : props.days[i]!.short}
            {mark(on)}
          </a>
        )
      })}
    </div>
  )
  const image = (src: string) => (
    <img src={src} width={64} height={64} alt="" decoding="async" fetchPriority="low" />
  )
  const force = (level: number) => (
    <LevelForce band={level as 1 | 2 | 3 | 4} ball={ballPicture(choices.sport ?? 'football')} />
  )

  const question = (
    part: string,
    name: string,
    value: string,
    picture: ReactNode,
    answers: ReactNode,
  ) => (
    <details
      name="lp-question"
      className="lp-part"
      data-part={part}
      {...(load[part] && {
        onPointerEnter: load[part],
        onFocus: load[part],
        onToggle: load[part],
      })}
    >
      <summary>
        <span className="lp-pic" aria-hidden>
          {picture}
        </span>
        <small>{name}</small> <strong>{value}</strong>
      </summary>
      <div className="lp-pop">{answers}</div>
    </details>
  )

  return (
    <section
      ref={section}
      className="lp-section lp-room"
      data-sport={choices.sport ?? undefined}
      aria-labelledby="landing-title"
    >
      <Room day={choices.days[0] ? Number(choices.days[0].slice(8)) : null} />
      <div className="lp-say">
        <h1 id="landing-title">
          {/* One block of text: the largest thing painted first, before any picture. */}
          {props.title.split('\n').map((line, i) => (
            <Fragment key={line}>
              {i > 0 && <br />} {line}
            </Fragment>
          ))}
        </h1>
        <p id="landing-lead">{props.lead}</p>
      </div>
      {props.board}
      <div className="lp-bar" role="group" aria-label={ui.search}>
        {question(
          'sport',
          ui.partSport,
          choices.sport ? sports[choices.sport]! : ui.allSports,
          (choices.sport ? [choices.sport] : ANY_SPORT).map((id) => (
            <Fragment key={id}>{image(ballPicture(id))}</Fragment>
          )),
          <>
            <a {...link({ sport: null }, choices.sport === null, { done })}>
              {ui.allSports}
              {mark(choices.sport === null)}
            </a>
            {FINDER_SPORTS.map((id) => (
              <a key={id} {...link({ sport: id }, choices.sport === id, { done })}>
                <img src={ballPicture(id)} width={64} height={64} alt="" loading="lazy" />
                {sports[id]}
                {mark(choices.sport === id)}
              </a>
            ))}
          </>,
        )}
        {question(
          'day',
          ui.partDay,
          dayText,
          image(PICTURE.day),
          <>
            {quick}
            {Calendar ? (
              <Calendar
                locale={props.locale}
                days={props.days}
                chosen={choices.days}
                busy={props.busy}
                known={props.known}
                onDays={props.onDays}
                onDone={done}
                ui={ui}
              />
            ) : (
              props.days.slice(0, props.week).map((d) => {
                const on = choices.days.includes(d.key)
                const free = !props.busy.has(d.key) && props.known(d.key)
                return (
                  <a
                    key={d.key}
                    {...link({ days: [d.key] }, on, { done })}
                    data-free={free || undefined}
                  >
                    <small aria-hidden>{d.top}</small>
                    <b aria-hidden>{Number(d.key.slice(8))}</b>
                    <span className="sr-only">
                      {d.label}
                      {free && `, ${ui.dayFree}`}
                    </span>
                    {mark(on)}
                  </a>
                )
              })
            )}
          </>,
        )}
        {question(
          'area',
          ui.partArea,
          props.near ? ui.nearMe : (area?.label ?? cityName),
          image(PICTURE.area),
          <>
            <p role="status">{note}</p>
            {props.onNear && (
              <button type="button" onClick={props.onNear} aria-pressed={props.near}>
                {ui.nearMe}
              </button>
            )}
            {Areas ? (
              <Areas
                locale={props.locale}
                provinces={props.provinces}
                chosen={here}
                home={area?.province ?? area?.id ?? city}
                near={props.near}
                counts={props.counts}
                whole={props.whole}
                onArea={(a) => {
                  props.onArea(a)
                  done()
                }}
                ui={ui}
              />
            ) : (
              props.provinces.map((a) => (
                <a
                  key={a.id}
                  {...link({ area: a.id, city: a.city }, a.id === here && !props.near)}
                  onClick={(e) => {
                    if (!plain(e)) return
                    e.preventDefault()
                    props.onArea(a)
                    done()
                  }}
                >
                  {a.label}
                  {mark(a.id === here && !props.near)}
                </a>
              ))
            )}
          </>,
        )}
        {question(
          'level',
          ui.partLevel,
          choices.level ? props.levels[choices.level]! : ui.allLevel,
          force(choices.level ?? 3),
          <>
            <a {...link({ level: null }, !choices.level, { done })}>
              {ui.allLevel}
              {mark(!choices.level)}
            </a>
            {LEVELS.map(({ id }) => (
              <a key={id} {...link({ level: id }, choices.level === id, { done })}>
                {force(id)}
                {props.levels[id]}
                {mark(choices.level === id)}
              </a>
            ))}
          </>,
        )}
        <a
          className="lp-go"
          href={props.answer}
          onClick={(e) => {
            if (!plain(e)) return
            e.preventDefault()
            closeQuestions(section.current)
            if (effects.current) effects.current.search(props.onSearch)
            else props.onSearch()
          }}
        >
          {ui.search}
        </a>
      </div>
    </section>
  )
}
