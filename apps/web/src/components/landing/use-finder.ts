'use client'

import { useRouter } from 'next/navigation'
import { createElement, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import type { Point } from '@/lib/distance'
import {
  choicesQuery,
  findGames,
  inCity,
  isRead,
  newGameQuery,
  signInHref,
  signUpHref,
  welcomeHref,
  type Choices,
} from '@/lib/finder'
import { daysWith } from '@/lib/finder-calendar'
import type { FinderProps } from './Finder'
import { fill, type GameView } from './view'

/** A press that stays on this page; any other is the browser's. */
export const plain = (e: MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

/** A choice as a link: the address does it without JavaScript. `at`: the position from now on; `done` runs after
 * the choice. */
export type Link = (
  next: Partial<Choices>,
  on: boolean,
  then?: { at?: Point | null; done?: () => void },
) => { href: string; 'aria-current': true | undefined; onClick: (e: MouseEvent) => void }

/**
 * What was chosen and which games answer it (ADR 0063), for every section of the landing. A choice answers
 * at once: the games are in the page, the address follows, and only a list that was cut asks the server
 * again. The visitor's position is asked for on a press, rounded, and stays in memory.
 */
export function useFinder(props: FinderProps) {
  const { locale, games, areas, cutAt } = props
  const router = useRouter()
  const [choices, setChoices] = useState(props.choices)
  const [me, setMe] = useState<Point | null>(null)
  const [note, setNote] = useState<ReactNode>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])

  // What the server read answers the sport it was asked for.
  const ofAsked = choices.sport === props.choices.sport
  const until = ofAsked ? props.until : cutAt
  const read = ofAsked ? props.read : []
  const city = choices.city ?? props.city
  const known = (day: string) => !props.failed && isRead(day, until?.at ?? null, read)

  const context = useMemo(() => ({ choices, me, areas }), [choices, me, areas])
  const fit = useMemo(
    () => findGames(games, city, context).fit.map((j) => j.game),
    [games, city, context],
  )
  const busy = useMemo(() => daysWith(games, city, context), [games, city, context])

  // What the server drew once follows by attribute: the links of the top bar and the menu.
  const createHref = signInHref(locale, `/games/new${newGameQuery(choices)}`)
  useEffect(() => {
    const follow = (kind: string, change: (a: HTMLAnchorElement) => void) =>
      document.querySelectorAll<HTMLAnchorElement>(`a[data-follows='${kind}']`).forEach(change)
    follow('choices', (a) => void (a.search = choicesQuery(choices)))
    follow('sign-in', (a) => a.setAttribute('href', welcomeHref(locale, choices, 'sign-in')))
    follow('new', (a) => a.setAttribute('href', createHref))
  }, [choices, locale, createHref])

  const hrefOf = (next: Partial<Choices>) => `/${locale}${choicesQuery({ ...choices, ...next })}`
  const choose = (next: Partial<Choices>, position: Point | null = me) => {
    const now = { ...choices, ...next }
    const href = hrefOf(next)
    setChoices(now)
    setMe(position)
    // Compared with what the server answered last: a press must not drop a question still on its way.
    const sameSport = now.sport === props.choices.sport
    const end = (sameSport ? props.until : cutAt)?.at ?? null
    const unread = now.days.some(
      (d) => !isRead(d, end) && !(sameSport && props.choices.days.includes(d)),
    )
    if ((cutAt !== null && !sameSport) || unread) router.replace(href, { scroll: false })
    else history.replaceState(null, '', href)
  }
  const link: Link = (next, on, { at, done } = {}) => ({
    href: hrefOf(next),
    'aria-current': on || undefined,
    onClick: (e) => {
      if (!plain(e)) return
      e.preventDefault()
      setNote(null)
      choose(next, at)
      done?.()
    },
  })

  const { ui } = props
  const nearMe = () => {
    setNote(ui.asking)
    void import('@/lib/viewer-position')
      .then((m) => m.askPosition())
      .catch(() => 'unavailable' as const)
      .then((at) => {
        if (typeof at === 'string') return setNote(at === 'denied' ? ui.denied : ui.unavailable)
        const inside = props.boxes.find(
          ({ box }) => at.lat <= box.n && at.lat >= box.s && at.lng >= box.w && at.lng <= box.e,
        )
        const home = inside?.id ?? 'elsewhere'
        choose({ area: null }, at)
        if (home === city) return setNote(null)
        // The address may hold the city only when they say so themselves: offered, not done.
        const label = props.cities.find((c) => c.id === home)?.label ?? ''
        setNote(
          createElement(
            'a',
            link({ city: home, area: null }, false, { at }),
            fill(ui.inOther, { city: label }),
          ),
        )
      })
  }

  return {
    choices,
    city,
    fit,
    busy,
    known,
    near: me !== null,
    note,
    nearMe: ready ? nearMe : null,
    ready,
    until,
    empty: !props.failed && until === null && cutAt === null && !games.some((g) => inCity(g, city)),
    // A list that was cut knows its games and not how many more there are.
    whole: until === null || (choices.days.length > 0 && choices.days.every(known)),
    choose,
    link,
    hrefOf,
    createHref,
    allHref: welcomeHref(locale, choices, 'sign-up', 'games'),
    gameHref: (g: GameView) => signUpHref(locale, `/games/${g.id}${choicesQuery(choices)}`),
  }
}
