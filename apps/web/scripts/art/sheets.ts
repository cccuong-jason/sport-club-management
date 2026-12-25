import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as lucide from 'lucide-react'
import { ACTS, portrait, type ActId } from '../../src/components/art/acts'
import { svg } from '../../src/components/art/draw'
import { ICONS, iconSvg, type IconId } from '../../src/components/art/icons'
import { PEOPLE, type PersonId } from '../../src/components/art/people'
import { PICTURES } from './moving'
import { castFor } from '../../src/components/art/pick'
import { SCENES, type SceneId } from '../../src/components/art/scenes'
import { BALLS, HELD, THINGS, type Thing } from '../../src/components/art/things'

const picture = (key: string) =>
  svg(PICTURES[key]!()).replace('<svg ', `<svg data-picture="${key}" `)
const figure = (html: string, title: string, note = '', c = '') =>
  `<figure class="${c}">${html}<figcaption><b>${title}</b>${note ? `<span>${note}</span>` : ''}</figcaption></figure>`
const WHO: Record<PersonId, string> = {
  striker: 'Tall and lean, a quiff',
  winger: 'Small, curls, a headband',
  back: 'Broad, hoops',
  veteran: 'About fifty, glasses, grey moustache',
  smasher: 'Badminton skirt and vest, a bun',
  setter: 'Hijab, long sleeves and tights',
  student: 'Student, a bob, glasses, a skirt',
  runner: 'Running blade',
  guard: 'Wheelchair basketball',
  centre: 'The tallest, in a vest',
  keeper: 'Goalkeeper: long sleeves, gloves',
  organiser: 'Organiser: cap, jacket, whistle',
  referee: 'Referee: a bob, whistle',
  friend: 'A friend on the bench',
  late: 'Late: motorbike helmet still on',
}
const DOES: Record<ActId, string> = {
  laces: 'Tying laces',
  stretch: 'Warming up',
  lunge: 'Warming up, a lunge',
  save: 'Dive save',
  tackle: 'Slide tackle',
  header: 'Header',
  spike: 'Spike',
  dink: 'Dink',
  serve: 'Serve',
  drink: 'Drinking water',
  time: 'Checking the time',
  wave: 'Waving in',
  whistle: 'Whistle and point',
  phone: 'Phone, ball under the arm',
  late: 'The late runner',
  push: 'Pushing the wheels',
  shoot: 'A shot from the chair',
  jump: 'It went in',
  sit: 'Waiting on the bench',
  lookUp: 'There it is, up there',
  signal: 'Looking for signal',
  signalLow: 'Finding the way',
  shelter: 'Bag as umbrella',
  highFive: 'High five',
  cheer: 'Group cheer',
  carry: 'Carrying the net',
  tea: 'Iced tea on stools',
  handUp: 'A hand up',
}
const SAYS: Record<SceneId, string> = {
  noGames: 'No games here',
  quiet: 'No notifications',
  approval: 'Waiting for approval',
  full: 'Game full',
  joined: 'Joined',
  cancelled: 'Cancelled',
  rain: 'Rained off',
  won: 'Won',
  lost: 'Lost',
  notFound: '404',
  error: 'Error',
  offline: 'Offline',
  locating: 'Finding your location',
  opening: 'Opening a game',
  teamIdle: 'Team without a match',
  loading: 'Loading',
}

/** Today's icon for the same job, where there is one. */
const TODAY: Partial<Record<IconId, string>> = {
  search: 'Search',
  place: 'MapPin',
  day: 'CalendarDays',
  time: 'Clock',
  person: 'UserRound',
  people: 'Users',
  team: 'ShieldCheck',
  level: 'Dumbbell',
  wallet: 'Wallet',
  bell: 'Bell',
  trophy: 'Trophy',
  medal: 'Medal',
  directions: 'Navigation',
  nearMe: 'LocateFixed',
  join: 'UserPlus',
  leave: 'LogOut',
  wait: 'Hourglass',
  cancelled: 'CircleX',
  confirmed: 'CircleCheck',
  settings: 'SlidersHorizontal',
  share: 'Share2',
  edit: 'Pencil',
  lock: 'Lock',
  warning: 'TriangleAlert',
  help: 'CircleHelp',
  host: 'Flag',
  news: 'Megaphone',
  receipt: 'Receipt',
  swap: 'ArrowLeftRight',
  sun: 'Sun',
  moon: 'Moon',
  check: 'Check',
  close: 'X',
  plus: 'Plus',
  minus: 'Minus',
  back: 'ArrowLeft',
  forward: 'ArrowRight',
  right: 'ChevronRight',
  left: 'ChevronLeft',
  down: 'ChevronDown',
  up: 'ChevronUp',
  out: 'ArrowUpRight',
  menu: 'Menu',
  more: 'MoreHorizontal',
}
const today = (id: IconId, size: number) => {
  const C = (lucide as unknown as Record<string, ComponentType<{ size: number }>>)[TODAY[id] ?? '']
  return C ? renderToStaticMarkup(createElement(C, { size })) : ''
}

export const TEXTURES = [
  ['tx-turf', 'Turf', '--brand-pitch'],
  ['tx-clay', 'Clay', '--court-badminton'],
  ['tx-wood', 'Wood court', '--court-futsal'],
  ['tx-net', 'Net mesh', '--court-tennis'],
  ['tx-rubber', 'Rubber floor', '--court-pickleball'],
  ['tx-beams', 'Floodlight beams', '--shorts-navy'],
  ['tx-paint', 'Worn line paint', '--court-basketball'],
  ['tx-rain', 'Rain', '--shorts-navy'],
] as const

const row = (html: string, c = '') => `<div class="row ${c}">${html}</div>`

export function sheet(name: string): string {
  if (name === 'cast') {
    const ids = Object.keys(PEOPLE) as PersonId[]
    return (
      row(ids.map((id) => figure(svg(portrait(id)), id, WHO[id])).join(''), 'cast') +
      `<h3>At 60 px, and by outline alone</h3>` +
      row(ids.map((id) => svg(portrait(id))).join(''), 'tiny') +
      row(ids.map((id) => svg(portrait(id))).join(''), 'tiny outline')
    )
  }
  if (name === 'acts')
    return (
      row(
        (Object.keys(ACTS) as ActId[]).map((id) => figure(picture(`act:${id}`), DOES[id])).join(''),
        'acts',
      ) +
      `<h3>The sports' own actions, by other people</h3>` +
      row(
        Object.keys(PICTURES)
          .filter((k) => k.startsWith('sport:'))
          .map((k) => figure(picture(k), k.slice(6).replace(' ', ', ').replace('_', ' ')))
          .join(''),
        'acts',
      )
    )
  if (name === 'scenes')
    return row(
      (Object.keys(SCENES) as SceneId[])
        .map((id) => figure(picture(`scene:${id}`), SAYS[id]))
        .join(''),
      'scenes',
    )
  if (name === 'things') {
    const hung = { ballbag: 135, floodlight: 225, hoop: 200, scoreboard: 120 } as Partial<
      Record<Thing, number>
    >
    return (
      row(
        (Object.keys(THINGS) as Thing[])
          .map((id) => {
            const { w, m } = THINGS[id]
            const h = hung[id] ?? 120
            return figure(
              `<svg class="art" aria-hidden="true" viewBox="${-w / 2 - 14} ${-h} ${w + 28} ${h + 14}">${m}</svg>`,
              id,
            )
          })
          .join(''),
        'things',
      ) +
      row(
        Object.entries({ ...BALLS, ...HELD })
          .map(([id, m]) =>
            figure(`<svg class="art" aria-hidden="true" viewBox="-36 -26 72 106">${m}</svg>`, id),
          )
          .join(''),
        'held',
      )
    )
  }
  if (name === 'icons')
    return `<div class="icons"><div class="icon head"><b></b><i>today</i><i>new</i><i>chosen</i><i>today 16</i><i>new 16</i><i>chosen 16</i></div>${(
      Object.keys(ICONS) as IconId[]
    )
      .map((id) => {
        const has = 'f' in ICONS[id]
        return `<div class="icon"><b>${id}</b><i>${today(id, 24)}</i><i>${iconSvg(id)}</i><i>${has ? iconSvg(id, { filled: true }) : ''}</i><i>${today(id, 16)}</i><i>${iconSvg(id, { size: 16 })}</i><i>${has ? iconSvg(id, { size: 16, filled: true }) : ''}</i></div>`
      })
      .join('')}</div>`
  if (name === 'textures')
    return (
      `<div class="textures">${TEXTURES.map(([c, title, on]) => `<div class="swatch ${c}" ${c === 'tx-paint' ? '' : 'data-texture'} style="background-color:${c === 'tx-wood' ? `color-mix(in srgb, hsl(var(${on})) 72%, hsl(var(--brand-ink)))` : `hsl(var(${on}))`}"><p><b>${title}</b><br>${c === 'tx-paint' ? 'For big marks, not under text.' : 'Small text on it stays readable.'}</p></div>`).join('')}</div>` +
      `<h3>On the page itself</h3><div class="textures">${TEXTURES.filter(([c]) => c !== 'tx-paint')
        .map(
          ([c, title]) =>
            `<div class="swatch page tx-page ${c}" data-texture><p><b>${title}</b><br>Small text on it stays readable.</p></div>`,
        )
        .join('')}</div>` +
      `<h3>Chalk, for an edge</h3><div class="chalks"><div class="tx-chalk"></div></div>`
    )
  if (name === 'rule')
    return `<div class="games">${['b6f1', '09ac', '7d3e', 'e512']
      .map(
        (id) =>
          `<div class="game"><b>Game ${id}</b>${row(
            castFor(id, 3)
              .map((w) => svg(portrait(w)))
              .join(''),
          )}<span>${castFor(id, 3).join(', ')}</span></div>`,
      )
      .join('')}</div>`
  if (name.startsWith('strip:')) {
    const pic = PICTURES[name.slice(6)]!()
    const n = 8
    const end = pic.stays ?? pic.seconds
    return `<h3>${name.slice(6)}</h3>${row(Array.from({ length: n }, (_, i) => figure(svg(pic, { at: (end * i) / n }), `${((end * i) / n).toFixed(2)} s`)).join(''), 'strip')}`
  }
  return ''
}
export const STRIPS = [
  'laces',
  'stretch',
  'save',
  'tackle',
  'header',
  'spike',
  'dink',
  'serve',
  'highFive',
  'cheer',
  'drink',
  'time',
  'wave',
  'carry',
  'tea',
  'handUp',
  'late',
  'push',
  'shoot',
  'whistle',
  'lookUp',
].map((id) => `strip:act:${id}`)
