/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
'use client'

import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import { datesOf, FINDER_SPORTS, isWeekend, type Choices, type CityId } from '@/lib/finder'
import { ballPicture } from './art'
import { Room } from './Scene'
import { useChange, useEffects } from './use-effects'
import { plain, type Link } from './use-finder'
import { fill, type AreaView, type DayView } from './view'

/*
 * The landing's first section (ADR 0081; styles/landing/room.css, motion in effects/room.ts): the promise in
 * a changing room, and a bar with three questions. Every answer is a link, so it works without JavaScript.
 */

export type HeroWords = Record<
  | 'partSport'
  | 'partDay'
  | 'partArea'
  | 'allSports'
  | 'allDays'
  | 'weekend'
  | 'manyDays'
  | 'chosen'
  | 'dayFree'
  | 'search'
  | 'nearMe'
  | 'everywhere'
  | 'asking'
  | 'denied'
  | 'unavailable'
  | 'inOther',
  string
>

export type HeroProps = {
  title: string
  lead: string
  choices: Choices
  /** The city shown, its areas and every city. */
  city: CityId
  cities: readonly { id: CityId; label: string }[]
  areas: readonly AreaView[]
  sports: Record<string, string>
  /** The next week, then any other day the address asks for. */
  days: readonly DayView[]
  /** How many of them can be picked here. */
  week: number
  /** Days that have a game for the other choices, and how far that is known. */
  busy: { has(day: string): boolean }
  known: (day: string) => boolean
  near: boolean
  note: ReactNode
  /** Asks for the position; null until JavaScript runs. */
  onNear: (() => void) | null
  link: Link
  /** The answer, for somebody without JavaScript; `onSearch` goes there. */
  answer: string
  onSearch: () => void
  ui: HeroWords
}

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
  useChange([choices.area, city, props.near].join(), () => effects.current?.nudge())

  useEffect(() => {
    const press = (e: PointerEvent) =>
      (e.target as Element).closest('.lp-bar') ?? closeQuestions(section.current)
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
  const first = props.days.find((d) => d.key === choices.days[0])
  const dayText = !first
    ? ui.allDays
    : choices.days.length === 1
      ? first.short
      : isWeekend(choices.days)
        ? ui.weekend
        : (datesOf(choices.days).text ?? fill(ui.manyDays, { count: choices.days.length }))

  const question = (part: string, name: string, value: string, answers: ReactNode) => (
    <details name="lp-question" className="lp-part" data-part={part}>
      <summary>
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
      <div className="lp-bar" role="group" aria-label={ui.search}>
        {question(
          'sport',
          ui.partSport,
          choices.sport ? sports[choices.sport]! : ui.allSports,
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
          <>
            <a {...link({ days: [] }, !first, { done })}>
              {ui.allDays}
              {mark(!first)}
            </a>
            {props.days.slice(0, props.week).map((d) => {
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
            })}
          </>,
        )}
        {question(
          'area',
          ui.partArea,
          props.near ? ui.nearMe : (area?.label ?? cityName),
          <>
            <p role="status">{note}</p>
            <div className="lp-cities">
              {props.cities.map((c) => (
                <a key={c.id} {...link({ city: c.id, area: null }, c.id === city, { at: null })}>
                  {c.label}
                  {mark(c.id === city)}
                </a>
              ))}
            </div>
            {props.onNear && (
              <button type="button" onClick={props.onNear} aria-pressed={props.near}>
                {ui.nearMe}
              </button>
            )}
            <a {...link({ area: null, city }, !area && !props.near, { at: null, done })}>
              {fill(ui.everywhere, { city: cityName })}
              {mark(!area && !props.near)}
            </a>
            {areas.map((a) => (
              <a
                key={a.id}
                {...link({ area: a.id, city: a.city }, a.id === choices.area, { at: null, done })}
              >
                {a.label}
                {mark(a.id === choices.area)}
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
