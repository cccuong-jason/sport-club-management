'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, type MouseEvent } from 'react'
import { distanceKm, type Point } from '@/lib/distance'
import {
  choicesQuery,
  findGames,
  inCity,
  isAreaCode,
  isRead,
  newGameQuery,
  NO_CHOICES,
  signInHref,
  signUpHref,
  welcomeHref,
  type Choices,
} from '@/lib/finder'
import { daysWith } from '@/lib/finder-calendar'
import type { FinderProps } from './Finder'
import type { AreaView, GameView } from './view'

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
  const { locale, games, cutAt } = props
  const router = useRouter()
  const [choices, setChoices] = useState(props.choices)
  const [me, setMe] = useState<Point | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])

  // An area from the list is not in the page yet: it is brought along.
  const [picked, setPicked] = useState<AreaView | null>(null)
  const areas = useMemo(
    () => (picked ? [...props.areas.filter((a) => a.id !== picked.id), picked] : props.areas),
    [props.areas, picked],
  )

  // What the server read answers the sport and the area it was asked for.
  const codeOf = (c: Choices) => (isAreaCode(c.area) ? c.area : null)
  const code = codeOf(choices)
  const isAsked = (c: Choices) =>
    c.sport === props.choices.sport && codeOf(c) === codeOf(props.choices)
  const ofAsked = isAsked(choices)
  const until = ofAsked ? props.until : cutAt
  const read = ofAsked ? props.read : []
  const city = choices.city ?? props.city
  // A ward, a province or the visitor's own position says more than the city of an older link.
  const scope = code || me ? null : city
  const known = (day: string) => !props.failed && isRead(day, until?.at ?? null, read)

  const context = useMemo(() => ({ choices, me, areas }), [choices, me, areas])
  const fit = useMemo(
    () => findGames(games, scope, context).fit.map((j) => j.game),
    [games, scope, context],
  )
  const busy = useMemo(() => daysWith(games, scope, context), [games, scope, context])

  const whole = until === null || (choices.days.length > 0 && choices.days.every(known))

  /** The games for the other choices, wherever they are: the numbers beside the areas. */
  const everywhere = useMemo(
    () =>
      findGames(games, null, { choices: { ...choices, area: null }, me: null, areas }).fit.map(
        (j) => j.game,
      ),
    [games, choices, areas],
  )
  const counts = useMemo(() => {
    const n = new Map<string, number>()
    for (const g of everywhere)
      for (const id of [g.ward, g.province]) if (id) n.set(id, (n.get(id) ?? 0) + 1)
    return n
  }, [everywhere])
  // Nobody has opened a game there, whatever else was chosen.
  const noneHere =
    (code !== null || me !== null) &&
    until === null &&
    !props.failed &&
    findGames(games, null, { choices: { ...NO_CHOICES, area: code }, me, areas }).fit.length === 0
  /** Without a game there: the nearest ward that has one. */
  const nearest = useMemo(() => {
    const from = me ?? (code && areas.find((a) => a.id === code))
    if (!from || fit.length > 0) return null
    let best: { km: number; game: GameView } | null = null
    for (const game of everywhere) {
      if (!game.at || !game.ward || !game.place) continue
      const km = distanceKm(from, game.at)
      if (!best || km < best.km) best = { km, game }
    }
    if (!best) return null
    const { ward, place, at, city } = best.game
    return { id: ward!, label: place!, ...at!, city: city ?? 'elsewhere' } satisfies AreaView
  }, [me, code, areas, fit, everywhere])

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
    const same = isAsked(now)
    const end = (same ? props.until : cutAt)?.at ?? null
    const unread = now.days.some(
      (d) => !isRead(d, end) && !(same && props.choices.days.includes(d)),
    )
    if ((cutAt !== null && !same) || unread) router.replace(href, { scroll: false })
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
        choose({ area: null, city: null }, at)
        setNote(null)
      })
  }

  /** An area from the list: its name and place come with it. */
  const area = (a: AreaView) => {
    setPicked(a)
    setNote(null)
    choose({ area: a.id, city: a.city }, null)
  }

  return {
    choices,
    areas,
    area,
    counts,
    noneHere,
    nearest,
    city,
    fit,
    busy,
    known,
    near: me !== null,
    note,
    nearMe: ready ? nearMe : null,
    ready,
    until,
    empty:
      !props.failed && until === null && cutAt === null && !games.some((g) => inCity(g, scope)),
    // A list that was cut knows its games and not how many more there are.
    whole,
    choose,
    link,
    hrefOf,
    createHref,
    allHref: welcomeHref(locale, choices, 'sign-up', 'games'),
    gameHref: (g: GameView) => signUpHref(locale, `/games/${g.id}${choicesQuery(choices)}`),
  }
}
