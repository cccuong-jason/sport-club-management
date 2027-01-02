'use client'

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { lightCourts, type CourtId } from '@/lib/courts'
import type { Choices, CityId } from '@/lib/finder'
import { CitySection, type CityWords } from './City'
import { Hero, type HeroWords } from './Hero'
import { Panels } from './Panels'
import { Edge, Seam } from './Seam'
import { Shown } from './ShownGame'
import { useEffects } from './use-effects'
import { plain, useFinder } from './use-finder'
import {
  areaOf,
  lacksOne,
  type AreaView,
  type Copy,
  type DayView,
  type GameView,
  type ProvinceView,
} from './view'

/** How far a list goes, and that day in words. */
type Until = { at: string; label: string } | null

export type FinderProps = {
  locale: string
  title: string
  lead: string
  board?: ReactNode
  choices: Choices
  city: CityId
  cities: { id: CityId; label: string }[]
  /** All 34 provinces, by name. */
  provinces: ProvinceView[]
  games: GameView[]
  /** How far the games are complete for the chosen sport, and for every other one. */
  until: Until
  cutAt: Until
  /** Days read by themselves, for the choices the server answered. */
  read: string[]
  failed: boolean
  sports: Record<string, string>
  days: DayView[]
  week: number
  levels: Record<string, string>
  areas: AreaView[]
  copy: Copy
  ui: HeroWords & CityWords
  sportsTitle: string
  sportsBody: string
  /** Between the city and the sports, and after them: sections the server draws. */
  story?: ReactNode
  end?: ReactNode
}

/**
 * The landing from top to bottom (ADR 0063, 0081). The sections that find a game share what was chosen (`useFinder`)
 * and the game the city shows, and nothing else: each has its own stylesheet and effects, so this is the
 * one place that knows their order.
 */
export function Finder(props: FinderProps) {
  const finder = useFinder(props)
  const { choices, city, link, hrefOf, choose } = finder
  const [searches, setSearches] = useState(0)
  const [asked, setAsked] = useState<CourtId | null>(null)
  const lit = useMemo(() => lightCourts(finder.fit), [finder.fit])
  const shown = asked && lit.has(asked) ? asked : ([...lit.keys()][0] ?? null)
  const game = lacksOne((shown && lit.get(shown)) || null, finder.fit)
  const main = useRef<HTMLElement>(null)
  useEffects(main, () => import('./effects/journey').then((m) => m.startJourney))
  const toCity = () => {
    const section = document.getElementById('city')
    section?.scrollIntoView()
    section?.querySelector('h2')?.focus({ preventScroll: true })
    setSearches((n) => n + 1)
  }
  const answer = `${hrefOf({})}#city`

  return (
    <Shown.Provider value={game ? `${game.time}, ${areaOf(game, finder.areas, props.copy)}` : null}>
      <main ref={main} className="landing">
        <Hero
          title={props.title}
          lead={props.lead}
          board={props.board}
          locale={props.locale}
          levels={props.levels}
          choices={choices}
          city={city}
          cities={props.cities}
          areas={finder.areas}
          provinces={props.provinces}
          counts={finder.counts}
          whole={finder.whole}
          onArea={finder.area}
          sports={props.sports}
          days={props.days}
          week={props.week}
          busy={finder.busy}
          known={finder.known}
          near={finder.near}
          note={finder.note}
          onNear={finder.nearMe}
          link={link}
          onDays={(days) => choose({ days })}
          answer={answer}
          onSearch={toCity}
          ui={props.ui}
        />
        <Seam ball="tennis" />
        <Edge to="city" />
        <CitySection
          games={finder.fit}
          lit={lit}
          shown={shown}
          onShow={setAsked}
          empty={finder.empty}
          whole={finder.whole}
          lookedTo={finder.until?.label ?? null}
          failed={props.failed}
          level={choices.level && props.levels[choices.level]!}
          areas={finder.areas}
          noneHere={finder.noneHere}
          nearest={finder.nearest}
          onArea={finder.area}
          gameHref={finder.gameHref}
          again={answer}
          createHref={finder.createHref}
          allHref={finder.allHref}
          link={link}
          searches={searches}
          ready={finder.ready}
          copy={props.copy}
          ui={props.ui}
        />
        {props.story}
        <Panels
          title={props.sportsTitle}
          body={props.sportsBody}
          names={props.sports}
          link={(sport) => ({
            href: `${hrefOf({ sport })}#city`,
            onClick: (e) => {
              if (!plain(e)) return
              e.preventDefault()
              choose({ sport })
              toCity()
            },
          })}
        />
        {props.end}
      </main>
    </Shown.Provider>
  )
}
