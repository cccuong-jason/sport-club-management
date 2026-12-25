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
import { BallForce } from '@/components/sport-art/BallForce'
import { SportBall } from '@/components/sport-art/SportArt'
import { areaAt, frameOf, layoutMap } from '@/lib/city-map'
import type { CityBox } from '@/lib/cities'
import type { Point } from '@/lib/distance'
import {
  choicesQuery,
  countOn,
  datesOf,
  findGames,
  firstDays,
  fitShown,
  hasChoices,
  isWeekend,
  newGameQuery,
  pickDay,
  sameDays,
  signUpHref,
  welcomeHref,
  type Choices,
  type CityId,
  type FinderSport,
  type LevelId,
} from '@/lib/finder'
import { sportColors } from '@/lib/sport-art'
import type { Answers } from './Answers'
import { CityMap } from './CityMap'
import { PickCard } from './PickCard'
import { opens, Sheet } from './Sheet'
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
  /** `label` is the whole date, `short` what people say ("Today", "Mon 28"), `word` without its number. */
  days: { key: string; label: string; short: string; word: string }[]
  levels: { id: LevelId; label: string; hint: string }[]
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
    | 'partSport'
    | 'partLevel'
    | 'partDay'
    | 'allSports'
    | 'allLevels'
    | 'allDays'
    | 'close'
    | 'weekend'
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
  const where = useRef<HTMLDialogElement>(null)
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
  const choose = (next: Partial<Choices>, position: Point | null = me, stay = false) => {
    const now = { ...choices, ...next }
    const href = `/${locale}${choicesQuery(now)}`
    setChoices(now)
    setMe(position)
    // One answer closes its sheet; days can be several.
    if (!stay) root.current?.querySelector<HTMLDialogElement>('dialog[open]')?.close()
    const elsewhere = now.city !== null && now.city !== city
    const cut = cutAt !== null && now.sport !== choices.sport
    if (elsewhere || cut) router.replace(href, { scroll: false })
    else history.replaceState(null, '', href)
    // Without the code of the cards the server can still answer.
    wakeCards().catch(() => location.assign(href))
  }
  /** A choice as a link: the address does it without JavaScript. */
  const link = (next: Partial<Choices>, on: boolean, position?: Point | null, stay?: boolean) => ({
    href: hrefOf(next),
    'aria-current': on || undefined,
    onClick: (e: MouseEvent) => {
      if (!plain(e)) return
      e.preventDefault()
      setNote(null)
      choose(next, position, stay)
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
          if (where.current && !where.current.open) where.current.showModal()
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

  /** For a browser that does not know `commandfor` yet. */
  const openSheet = (e: MouseEvent<HTMLElement>) => {
    if ('commandForElement' in HTMLButtonElement.prototype) return
    const id = (e.target as Element).closest('[commandfor]')?.getAttribute('commandfor')
    if (id) (document.getElementById(id) as HTMLDialogElement | null)?.showModal()
  }

  const onMap = (e: MouseEvent<HTMLElement>) => {
    if (!drawn || !frame || (e.target as Element).closest('a, button')) return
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
            <a data-every {...link({ area: null, city }, !area && !me, null)}>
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
  const inStrip = { ...words, dayShown: true }
  const said = best ? reasonsOf(best, inStrip) : []
  // The strip says the day and shows the ball already: only what differs, or tells something new.
  const why =
    best &&
    reasonsOf(
      { ...best, yes: best.yes.filter((r) => 'is' in r && r.is !== 'day' && r.is !== 'sport') },
      inStrip,
    )[0]
  // The district stands after the venue, unless that line names it already.
  const namesArea =
    why?.about === 'area' || (why?.about === 'near' && !me && g?.area === choices.area)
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

  // Without a sport the ones most played here lie on the court, the first of them large.
  const [lead, ...mates] = props.sports.slice(0, 3).map((s) => s.id)
  const shownSport = choices.sport ?? lead ?? 'football'
  const quick = firstDays(props.days.map((d) => d.key))
  const other = props.days.slice(2)
  const others = quick.some((d) => sameDays(d, choices.days)) ? [] : choices.days
  const dayName = (key: string) => props.days.find((d) => d.key === key)!
  /** Days we know to have no game that suits: quieter, and said to a screen reader. */
  const isFree = (days: string[]) =>
    !props.failed &&
    games.length > 0 &&
    days.every((d) => countOn(d, games, city, context, until) === 0)
  const dayLink = (days: string[], label: string, next: string[], on: boolean, stay = false) => (
    <li key={days.join()} data-wide={days.length > 1 || undefined}>
      <a {...link({ days: next }, on, undefined, stay)} data-free={isFree(days) || undefined}>
        <b aria-hidden>{datesOf(days)}</b>
        <span>{label}</span>
        <span className="sr-only">
          , {days.map((d) => dayName(d).label).join(', ')}
          {isFree(days) && `, ${ui.dayFree}`}
        </span>
        {mark(on)}
      </a>
    </li>
  )

  const dayWord =
    choices.days.length === 0
      ? ui.allDays
      : isWeekend(choices.days)
        ? ui.weekend
        : choices.days.length === 1
          ? dayName(choices.days[0]!).word
          : ''

  return (
    <main ref={root} className="landing" onClick={openSheet}>
      <section className="finder" data-hero style={vars(sport)} aria-labelledby="landing-title">
        <h1 id="landing-title">{props.title}</h1>
        <p id="landing-lead" className="landing-lead">
          {props.lead}
        </p>
        <PickCard
          sport={shownSport}
          mates={choices.sport ? [] : mates}
          level={choices.level}
          dates={datesOf(choices.days)}
          dayLabel={choices.days.map((d) => dayName(d).label).join(', ')}
          parts={{
            sport: {
              id: 'pick-sport',
              name: ui.partSport,
              value: props.sports.find((s) => s.id === choices.sport)?.label ?? ui.allSports,
            },
            level: {
              id: 'pick-level',
              name: ui.partLevel,
              value: props.levels.find((l) => l.id === choices.level)?.label ?? ui.allLevels,
            },
            day: { id: 'pick-day', name: ui.partDay, value: dayWord },
          }}
        />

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
                  <button type="button" data-on={area ? '' : undefined} {...opens('pick-area')}>
                    {area?.label ?? ui.where}
                  </button>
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
                <p className="where-title">{ui.whereTitle}</p>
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
                  {g.district && !namesArea && <span className="answer-area">, {g.district}</span>}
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

        <Sheet id="pick-sport" title={ui.sports} close={ui.close}>
          <ul className="sheet-sports">
            {props.sports.map((s) => {
              const on = choices.sport === s.id
              return (
                <li key={s.id}>
                  <a {...link({ sport: s.id }, on)}>
                    <SportBall sport={s.id} size={84} />
                    <span>{s.label}</span>
                    {mark(on)}
                  </a>
                </li>
              )
            })}
          </ul>
          <a className="sheet-any" {...link({ sport: null }, choices.sport === null)}>
            {ui.allSports}
            {mark(choices.sport === null)}
          </a>
        </Sheet>
        <Sheet id="pick-level" title={ui.levels} close={ui.close}>
          <ul className="sheet-levels">
            {props.levels.map((l) => {
              const on = choices.level === l.id
              return (
                <li key={l.id}>
                  <a {...link({ level: l.id }, on)}>
                    <BallForce sport={shownSport} level={l.id} view="tile" />
                    <span>
                      <b>{l.label}</b>
                      {mark(on)}
                      <small>{l.hint}</small>
                    </span>
                  </a>
                </li>
              )
            })}
          </ul>
          <a className="sheet-any" {...link({ level: null }, choices.level === null)}>
            {ui.allLevels}
            {mark(choices.level === null)}
          </a>
        </Sheet>
        <Sheet id="pick-day" title={ui.days} close={ui.close}>
          <ul className="sheet-days">
            {quick.map((days) =>
              dayLink(
                days,
                days.length > 1 ? ui.weekend : dayName(days[0]!).word,
                days,
                sameDays(days, choices.days),
              ),
            )}
            {other.map((d) =>
              dayLink(
                [d.key],
                d.word,
                pickDay(choices.days, d.key, quick),
                others.includes(d.key),
                true,
              ),
            )}
          </ul>
          <a className="sheet-any" {...link({ days: [] }, choices.days.length === 0)}>
            {ui.allDays}
            {mark(choices.days.length === 0)}
          </a>
        </Sheet>
        {drawn && (
          <Sheet id="pick-area" ref={where} title={ui.whereTitle} close={ui.close}>
            {typeof note === 'string' && note && <p>{note}</p>}
            <div className="where">{places}</div>
          </Sheet>
        )}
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
