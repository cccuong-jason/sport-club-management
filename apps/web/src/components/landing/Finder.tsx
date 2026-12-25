'use client'

import { useRouter } from 'next/navigation'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { kitOf } from '@/components/brand/look'
import { SportBall } from '@/components/sport-art/SportArt'
import { areaAt, frameOf, layoutMap } from '@/lib/city-map'
import type { CityBox } from '@/lib/cities'
import type { Point } from '@/lib/distance'
import {
  choicesQuery,
  countOn,
  findGames,
  firstDays,
  fitShown,
  hasChoices,
  LEVELS,
  newGameQuery,
  pickDay,
  sameDays,
  signUpHref,
  splitSports,
  welcomeHref,
  type Choices,
  type CityId,
  type FinderSport,
} from '@/lib/finder'
import { sportColors } from '@/lib/sport-art'
import type { Answers } from './Answers'
import { CityMap } from './CityMap'
import { fill, joinWords, reasonsOf, type AreaView, type Copy, type GameView } from './view'

/*
 * The landing's finder (ADR 0063): say what suits you, see it on the map and on cards, join. The
 * server draws all of it from the address, and every choice is a link, so it works without
 * JavaScript. With it a choice answers at once: the games are in the page, the address follows, and
 * only a list that was cut asks the server again. The visitor's position is asked for on a press,
 * rounded, and stays in this component's memory.
 */

type AnswersType = typeof Answers
const loadAnswers = () => import('./Answers').then((m) => m.Answers)

export type FinderProps = {
  locale: string
  title: string
  lead: string
  choices: Choices
  /** The city shown, and its drawing; no drawing means cards without a map. */
  city: CityId
  drawn: (CityBox & { drawing: ReactNode; label: string }) | null
  cities: { id: CityId; label: string }[]
  /** The drawn cities' boxes, to tell a visitor who is in the other one. */
  boxes: { id: CityId; box: CityBox['box'] }[]
  games: GameView[]
  /** How far the games are complete for the chosen sport, and for every other one. */
  until: string | null
  cutAt: string | null
  failed: boolean
  /** Those with most games first. */
  sports: { id: FinderSport; label: string }[]
  /** `label` is the whole date, `short` what people say: "Today", "Mon 28". */
  days: { key: string; label: string; short: string }[]
  levels: { id: number; label: string; figure: ReactNode }[]
  areas: AreaView[]
  copy: Copy
  ui: Record<
    | 'sports'
    | 'days'
    | 'levels'
    | 'chosen'
    | 'nearMe'
    | 'where'
    | 'whereTitle'
    | 'everywhere'
    | 'askWhere'
    | 'asking'
    | 'denied'
    | 'unavailable'
    | 'inOther'
    | 'moreSports'
    | 'weekend'
    | 'otherDay'
    | 'dayFree'
    | 'answer'
    | 'map'
    | 'credit'
    | 'knowTitle'
    | 'knowLead'
    | 'knowLeft'
    | 'knowLevel'
    | 'knowHost'
    | 'knowHostWord'
    | 'openTitle'
    | 'openBody'
    | 'openKept'
    | 'openCta'
    | 'blankSport'
    | 'blankDay'
    | 'blankArea',
    string
  >
  kit: { stand: ReactNode; run: ReactNode }
  line: ReactNode
  opener: ReactNode
  /** The first cards, drawn by the server. */
  children: ReactNode
}

const vars = (sport: string | null) => sportColors(sport) as CSSProperties

const plain = (e: MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

export function Finder(props: FinderProps) {
  const { locale, city, drawn, games, cutAt, areas, copy, ui } = props
  const router = useRouter()
  const root = useRef<HTMLElement>(null)
  const where = useRef<HTMLDetailsElement>(null)
  const moreSports = useRef<HTMLDetailsElement>(null)
  const [choices, setChoices] = useState(props.choices)
  const until = choices.sport === props.choices.sport ? props.until : cutAt
  const [me, setMe] = useState<Point | null>(null)
  const [note, setNote] = useState<ReactNode>(null)
  const [ready, setReady] = useState(false)
  const [Cards, setCards] = useState<ComponentType<Parameters<AnswersType>[0]> | null>(null)

  const context = useMemo(() => ({ choices, me, areas }), [choices, me, areas])
  const found = useMemo(() => findGames(games, city, context), [games, city, context])
  const byId = useMemo(() => new Map(games.map((g) => [g.id, g])), [games])
  const { best } = found
  const asked = hasChoices(choices, me)
  const words = { copy, areas, choices, mine: me !== null, locale }
  const sport = choices.sport ?? best?.game.sport ?? 'football'
  const here = areas.filter((a) => a.city === city)
  const area = here.find((a) => a.id === choices.area) ?? null

  // ---- the map ------------------------------------------------------------------------------

  const placed = useMemo(
    () => games.flatMap((g) => (g.at && g.city === city ? [{ ...g, at: g.at }] : [])),
    [games, city],
  )
  const frame = useMemo(
    () =>
      drawn &&
      // The window moves only for an area outside it, so the kit runs over still ground.
      frameOf(drawn, [...placed.map((g) => g.at), ...(area ? [area] : [])], placed.length === 0),
    [drawn, placed, area],
  )
  const layout = useMemo(() => {
    if (!drawn || !frame) return null
    // Before a choice only the next few; after one, the games that suit or nearly do.
    const shown = [...found.fit.slice(0, asked ? undefined : 7), ...(asked ? found.near : [])]
    const ids = new Set(shown.map((j) => j.game.id))
    return layoutMap({
      city: drawn,
      frame,
      games: placed.filter((g) => ids.has(g.id)),
      best: best?.game.id ?? null,
      areas: here,
      chosen: choices.area ?? (best && !best.game.at ? best.game.area : null),
      me,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `here` follows `city` and `areas`
  }, [drawn, frame, found, asked, placed, best, areas, city, choices.area, me])

  // The kit runs to the game that suits, then stands beside it.
  const [going, setGoing] = useState<'left' | 'right' | null>(null)
  const stood = useRef(layout?.kit)
  useEffect(() => {
    const from = stood.current
    stood.current = layout?.kit
    if (!from || !layout || Math.hypot(from.x - layout.kit.x, from.y - layout.kit.y) < 4) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setGoing(layout.kit.x < from.x ? 'left' : 'right')
    const stop = setTimeout(() => setGoing(null), 900)
    return () => clearTimeout(stop)
  }, [layout])

  // What the server drew once follows by attribute: kits, the chosen area, the language links.
  useEffect(() => {
    root.current?.querySelectorAll<SVGElement>('[data-follows] svg[data-kit]').forEach((svg) => {
      svg.dataset.kit = kitOf(sport)
      svg.dataset.sport = sport
    })
    root.current
      ?.querySelectorAll<SVGElement>('[data-shape]')
      .forEach((p) => p.toggleAttribute('data-on', p.dataset.shape === choices.area))
    document.querySelectorAll<HTMLAnchorElement>('a[data-keeps-choices]').forEach((a) => {
      a.search = choicesQuery(choices)
    })
    document
      .querySelectorAll('a[data-sign-in]')
      .forEach((a) => a.setAttribute('href', welcomeHref(locale, choices, 'sign-in')))
  }, [sport, choices, drawn, locale])

  // ---- choosing -----------------------------------------------------------------------------

  const wakeCards = useCallback(() => loadAnswers().then((C) => setCards(() => C)), [])
  useEffect(() => {
    setReady(true)
    // The code of the next cards, once the page is quiet: a choice then answers at once.
    const idle = setTimeout(() => void loadAnswers().catch(() => {}), 2500)
    return () => clearTimeout(idle)
  }, [])

  const hrefOf = (next: Partial<Choices>) => `/${locale}${choicesQuery({ ...choices, ...next })}`
  const choose = (next: Partial<Choices>, position: Point | null = me) => {
    const now = { ...choices, ...next }
    const href = `/${locale}${choicesQuery(now)}`
    setChoices(now)
    setMe(position)
    for (const list of [where.current, moreSports.current]) {
      if (!list?.open) continue
      // What was pressed goes away with its list: a keyboard goes on from the list's button.
      if (list.contains(document.activeElement)) list.querySelector('summary')?.focus()
      list.open = false
    }
    const elsewhere = now.city !== null && now.city !== city
    const cut = cutAt !== null && now.sport !== choices.sport
    if (elsewhere || cut) router.replace(href, { scroll: false })
    else history.replaceState(null, '', href)
    // Without the code of the cards the server can still answer.
    wakeCards().catch(() => location.assign(href))
  }
  /** A choice as a link: the address does it without JavaScript. */
  const link = (next: Partial<Choices>, on: boolean, position?: Point | null) => ({
    href: hrefOf(next),
    'aria-current': on || undefined,
    onClick: (e: MouseEvent) => {
      if (!plain(e)) return
      e.preventDefault()
      setNote(null)
      choose(next, position)
    },
  })

  const nearMe = () => {
    setNote(ui.asking)
    void import('@/lib/viewer-position')
      .then((m) => m.askPosition())
      .catch(() => 'unavailable' as const)
      .then((at) => {
        if (typeof at === 'string') {
          setNote(at === 'denied' ? ui.denied : ui.unavailable)
          if (where.current) where.current.open = true
          return
        }
        const inside = props.boxes.find(
          ({ box }) => at.lat <= box.n && at.lat >= box.s && at.lng >= box.w && at.lng <= box.e,
        )
        const home = inside?.id ?? 'elsewhere'
        // Only they may tell the server which city they are in: offered, not done.
        setNote(
          home === city ? null : (
            <a {...link({ city: home, area: null }, false, at)}>
              {fill(ui.inOther, { city: props.cities.find((c) => c.id === home)?.label ?? '' })}
            </a>
          ),
        )
        choose({ area: null }, at)
      })
  }

  const onMap = (e: MouseEvent<HTMLElement>) => {
    if (!drawn || !frame || (e.target as Element).closest('a, button, details')) return
    const box = e.currentTarget.getBoundingClientRect()
    const near = areaAt(drawn, frame, here, {
      x: (e.clientX - box.left) / box.width,
      y: (e.clientY - box.top) / box.height,
    })
    if (near) choose({ area: near.id, city: near.city }, null)
  }

  const mark = (on: boolean) => on && <span className="sr-only"> ({ui.chosen})</span>
  const places = (
    <>
      <p className="where-title">{ui.whereTitle}</p>
      <ul className="where-cities">
        {props.cities.map((c) => (
          <li key={c.id}>
            <a {...link({ city: c.id, area: null }, c.id === city)}>
              {c.label}
              {mark(c.id === city)}
            </a>
          </li>
        ))}
      </ul>
      <ul>
        {drawn && (
          <li>
            <a {...link({ area: null, city }, !area && !me, null)}>
              {fill(ui.everywhere, { city: drawn.label })}
              {mark(!area && !me)}
            </a>
          </li>
        )}
        {here.map((a) => (
          <li key={a.id}>
            <a
              {...link(
                a.id === choices.area ? { area: null, city } : { area: a.id, city: a.city },
                a.id === choices.area,
                null,
              )}
            >
              {a.label}
              {mark(a.id === choices.area)}
            </a>
          </li>
        ))}
      </ul>
    </>
  )

  // ---- the one answer --------------------------------------------------------------------------

  const g = best?.game
  const said = best ? reasonsOf(best, words) : []
  // The strip says the day and shows the ball already: only what differs, or tells something new.
  const why =
    best &&
    reasonsOf(
      { ...best, yes: best.yes.filter((r) => 'is' in r && r.is !== 'day' && r.is !== 'sport') },
      words,
    )[0]
  const openHref = signUpHref(locale, `/games/new${newGameQuery(choices)}`)
  const told = g
    ? fill(found.fit.length ? copy.sayFit : copy.sayNear, {
        game: `${g.label}, ${g.venue}`,
        what: said.find((s) => !s.ok)?.text ?? '',
      })
    : props.failed
      ? copy.failed
      : copy.empty
  const kept = [
    props.sports.find((s) => s.id === choices.sport)?.label,
    props.days.find((d) => d.key === choices.days[0])?.short,
    area?.label,
  ]
  const partial = until !== null

  // ---- the three questions -----------------------------------------------------------------------

  const { first, rest } = splitSports(props.sports, choices.sport)
  const balls = (list: typeof first) => (
    <ul>
      {list.map((s) => {
        const on = choices.sport === s.id
        return (
          <li key={s.id}>
            <a {...link({ sport: on ? null : s.id }, on)} data-sport={s.id}>
              <SportBall sport={s.id} size={84} />
              <span>{s.label}</span>
              {mark(on)}
            </a>
          </li>
        )
      })}
    </ul>
  )

  const quick = firstDays(props.days.map((d) => d.key))
  const other = props.days.slice(2)
  const others = quick.some((d) => sameDays(d, choices.days)) ? [] : choices.days
  const dayName = (key: string) => props.days.find((d) => d.key === key)!
  /** Days we know to have no game that suits: quieter, and said to a screen reader. */
  const isFree = (days: string[]) =>
    !props.failed &&
    games.length > 0 &&
    days.every((d) => countOn(d, games, city, context, until) === 0)
  const dayLink = (days: string[], label: string, next: string[], on: boolean) => (
    <li key={days.join()}>
      <a {...link({ days: next }, on)} data-free={isFree(days) || undefined}>
        <span>{label}</span>
        <span className="sr-only">
          , {days.map((d) => dayName(d).label).join(', ')}
          {isFree(days) && `, ${ui.dayFree}`}
        </span>
        {mark(on)}
      </a>
    </li>
  )

  return (
    <main ref={root} className="landing">
      <section className="finder" data-hero style={vars(sport)} aria-labelledby="landing-title">
        <h1 id="landing-title">{props.title}</h1>
        <p id="landing-lead" className="landing-lead">
          {props.lead}
        </p>
        <div className="finder-tray">
          <nav aria-labelledby="ask-sport" className="finder-balls">
            <h2 id="ask-sport">{ui.sports}</h2>
            {balls(first)}
            <details ref={moreSports}>
              <summary>{ui.moreSports}</summary>
              {balls(rest)}
            </details>
          </nav>
          <div className="finder-later">
            <nav aria-labelledby="ask-day" className="finder-days">
              <h2 id="ask-day">{ui.days}</h2>
              <ul>
                {quick.map((days) => {
                  const on = sameDays(days, choices.days)
                  const label = days.length > 1 ? ui.weekend : dayName(days[0]!).short
                  return dayLink(days, label, on ? [] : days, on)
                })}
              </ul>
              {other.length > 0 && (
                <details>
                  <summary data-on={others.length > 0 || undefined}>
                    <span>{others.map((d) => dayName(d).short).join(', ') || ui.otherDay}</span>
                    {mark(others.length > 0)}
                  </summary>
                  <ul>
                    {other.map((d) =>
                      dayLink(
                        [d.key],
                        d.short,
                        pickDay(choices.days, d.key, quick),
                        others.includes(d.key),
                      ),
                    )}
                  </ul>
                </details>
              )}
            </nav>
            <nav aria-labelledby="ask-level" className="finder-levels" data-follows>
              <h2 id="ask-level">{ui.levels}</h2>
              <ul>
                {LEVELS.map(({ id }, i) => {
                  const on = choices.level === id
                  return (
                    <li key={id}>
                      <a {...link({ level: on ? null : id }, on)}>
                        {props.levels[i]!.figure}
                        <span>{props.levels[i]!.label}</span>
                        {mark(on)}
                      </a>
                    </li>
                  )
                })}
              </ul>
            </nav>
          </div>
        </div>

        <div className="finder-place" role="group" aria-label={ui.map}>
          <div>
            {drawn && frame && layout ? (
              <>
                <div className="map-tools">
                  {ready && (
                    <button type="button" onClick={nearMe} aria-pressed={me !== null}>
                      <svg viewBox="0 0 24 24" aria-hidden>
                        <path d="M9 5.5H15L18.5 9V15L15 18.5H9L5.5 15V9ZM12 1.5V5.5M12 18.5V22.5M1.5 12H5.5M18.5 12H22.5M11 11H13V13H11Z" />
                      </svg>
                      {ui.nearMe}
                    </button>
                  )}
                  <details ref={where}>
                    <summary data-on={area ? '' : undefined}>{area?.label ?? ui.where}</summary>
                    <div className="where">{places}</div>
                  </details>
                </div>
                <div className="map-fit">
                  {/* A tap on the map picks the nearest area; the list above is the same for a keyboard. */}
                  <div
                    className="city-map"
                    onClick={onMap}
                    data-follows
                    data-empty={!best || undefined}
                  >
                    <CityMap
                      drawing={drawn.drawing}
                      frame={frame}
                      layout={layout}
                      games={byId}
                      areas={here}
                      chosen={choices.area}
                      kit={props.kit}
                      going={going}
                      href={(id) =>
                        found.fit.slice(0, fitShown(asked)).some((j) => j.game.id === id) ||
                        found.near.some((j) => j.game.id === id)
                          ? `#game-${id}`
                          : signUpHref(locale, `/games/${id}`)
                      }
                    />
                  </div>
                  {!best && !area && <p className="map-ask">{ui.askWhere}</p>}
                </div>
              </>
            ) : (
              <div className="where" data-follows>
                {places}
                <span className="where-kit">{props.kit.stand}</span>
              </div>
            )}
            <div className="finder-note">
              <p role="status">{note}</p>
              {drawn && <a href="https://www.openstreetmap.org/copyright">{ui.credit}</a>}
            </div>
          </div>
        </div>

        <section className="finder-answer" aria-label={ui.answer} data-answer={g?.id ?? 'none'}>
          {g ? (
            <>
              <b className="answer-time">{g.time}</b>
              <div>
                <b>{g.when}</b>
                <span>
                  {g.venue}
                  {g.district && <span className="answer-area">, {g.district}</span>}
                </span>
                {why && <small data-off={why.ok ? undefined : ''}>{why.text}</small>}
              </div>
              <a
                className="btn"
                href={signUpHref(locale, `/games/${g.id}${choicesQuery(choices)}`)}
              >
                {joinWords(g, copy)}
                <span className="sr-only">: {g.label}</span>
              </a>
            </>
          ) : (
            <>
              <div>
                <b>{props.failed ? copy.failed : copy.empty}</b>
                <span>{props.failed ? copy.failedBody : copy.emptyBody}</span>
              </div>
              <a className="btn" href={openHref}>
                {copy.openFirst}
              </a>
            </>
          )}
        </section>
        <p className="sr-only" role="status">
          {asked ? told : ''}
        </p>
      </section>

      {Cards ? <Cards found={found} partial={partial} words={words} /> : props.children}

      {g && (
        <section className="know" style={vars(g.sport)} aria-labelledby="know">
          <h2 id="know">{ui.knowTitle}</h2>
          <p className="landing-lead">{ui.knowLead}</p>
          <div className="know-line" data-follows>
            {props.line}
          </div>
          <ul>
            <li>
              <b>{g.capacity - g.taken}</b> {ui.knowLeft}
            </li>
            <li>
              <b>{g.levelMin === g.levelMax ? g.levelMin : `${g.levelMin}\u2013${g.levelMax}`}</b>{' '}
              {ui.knowLevel}
            </li>
            <li>
              <b data-word>{ui.knowHostWord}</b> {ui.knowHost}
            </li>
          </ul>
        </section>
      )}

      <section className="open-own" style={vars(sport)} aria-labelledby="open-own">
        <div>
          <h2 id="open-own">{ui.openTitle}</h2>
          <p>{kept.some(Boolean) ? ui.openKept : ui.openBody}</p>
          <a className="btn" href={openHref}>
            {ui.openCta}
          </a>
        </div>
        <div className="blank-card" data-follows>
          <dl>
            {[ui.blankSport, ui.blankDay, ui.blankArea].map((name, i) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd data-blank={kept[i] ? undefined : ''}>{kept[i] ?? '?'}</dd>
              </div>
            ))}
          </dl>
          {props.opener}
        </div>
      </section>
    </main>
  )
}
