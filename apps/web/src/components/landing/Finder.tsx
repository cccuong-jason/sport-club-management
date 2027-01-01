'use client'

import { useState } from 'react'
import type { CityBox } from '@/lib/cities'
import type { Choices, CityId } from '@/lib/finder'
import { CitySection, type CityWords } from './City'
import { Hero, type HeroWords } from './Hero'
import { Panels } from './Panels'
import { plain, useFinder } from './use-finder'
import type { AreaView, Copy, DayView, GameView } from './view'

/** How far a list goes, and that day in words. */
type Until = { at: string; label: string } | null

export type FinderProps = {
  locale: string
  title: string
  lead: string
  choices: Choices
  city: CityId
  cities: { id: CityId; label: string }[]
  /** Where each drawn city is, to know which one a position is in. */
  boxes: { id: CityId; box: CityBox['box'] }[]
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
  level: string | null
  areas: AreaView[]
  copy: Copy
  ui: HeroWords & CityWords
  sportsTitle: string
}

/**
 * The sections that find a game (ADR 0063, 0081). They share what was chosen (`useFinder`) and nothing else: each
 * has its own stylesheet and effects, so this is the one place that knows their order.
 */
export function Finder(props: FinderProps) {
  const finder = useFinder(props)
  const { choices, city, link, hrefOf, choose } = finder
  const [searches, setSearches] = useState(0)
  const toCity = () => {
    const section = document.getElementById('city')
    section?.scrollIntoView()
    section?.querySelector('h2')?.focus({ preventScroll: true })
    setSearches((n) => n + 1)
  }
  const answer = `${hrefOf({})}#city`

  return (
    <main className="landing">
      <Hero
        title={props.title}
        lead={props.lead}
        choices={choices}
        city={city}
        cities={props.cities}
        areas={props.areas.filter((a) => a.city === city)}
        sports={props.sports}
        days={props.days}
        week={props.week}
        busy={finder.busy}
        known={finder.known}
        near={finder.near}
        note={finder.note}
        onNear={finder.nearMe}
        link={link}
        answer={answer}
        onSearch={toCity}
        ui={props.ui}
      />
      <CitySection
        games={finder.fit}
        whole={finder.whole}
        lookedTo={finder.until?.label ?? null}
        failed={props.failed}
        level={choices.level && props.level}
        areas={props.areas}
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
      <Panels
        title={props.sportsTitle}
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
    </main>
  )
}
