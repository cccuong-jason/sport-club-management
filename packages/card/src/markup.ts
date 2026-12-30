import { contrast, INK, WORDS, type CardColours } from './colour'
import { coloursOf, type Design } from './designs'
import {
  CARD,
  COLLAR,
  COLUMN,
  FIELD,
  placeOf,
  SHAPE,
  WINDOW,
  type Place,
  type Position,
} from './frame'
import { fitName, widthOf } from './name'

/*
 * The card as SVG markup, front and back (ADR 0076). It has to be XML as well (every attribute has a
 * value), for the shared picture reads it as a file. Text in, text out: the web puts it in an <svg>,
 * the shared picture draws it on a canvas, and the app can hand it to its own SVG view. Faces of type
 * are the classes `card-num` (the one slanted text of a card), `card-name` and `card-info`.
 */

export type CardPhoto = {
  href: string
  width: number
  height: number
  cutout: boolean
  position: Position
}

/** Drawings the caller has: markup in a box of 200 by 200, 1000 by 748 and 706 by 136. */
export type CardArt = {
  /** A sport's own drawing. */
  mark: (sport: string) => string
  city: string
  /** Its shirt has the colour `--shirt` and the sign on it `--sign`, where they are given. */
  logo: string
}

export type CardSkill = {
  label: string
  /** Null where nobody chose it yet: it is not on the card then. */
  score: number | null
}

export type CardInput = {
  /** Begins the ids in the markup: different for every card on a page. */
  id: string
  design: Design
  sport: string
  colour: { hue: number; depth: number } | null
  /** Null leaves the name out of a shared picture. */
  name: string | null
  position: string | null
  /** Null while fewer people than needed have chosen strengths. */
  score: number | null
  skills: CardSkill[]
  photo: CardPhoto | null
  /** Who stands on a card without a picture: a whole <svg> without its size. */
  figure: string | null
  /** In place of the skills while none has a number: how the numbers come. */
  hint: string
  /** The back: the first is the large one. */
  facts: { value: string; label: string }[]
  /** Other sports with games, each under its own drawing. */
  others: { sport: string; count: string }[]
  /** Positions and city, a line each. */
  lines: string[]
  /** On the back of a card without a score: how it gets one. */
  note: string | null
  art: CardArt
}

export const CARD_VIEW = `0 0 ${CARD.width} ${CARD.height}`

export const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )

/** The condensed face is about this much narrower than the one names are measured for. */
const INFO = 0.8
const sizeFor = (text: string, room: number, size: number, k = INFO) =>
  Math.round(Math.min(size, room / (widthOf(text) * k)) * 10) / 10

/** The wards are OpenStreetMap's (ODbL): the drawing names its source wherever it goes. */
const CREDIT = (ink: string) =>
  `<text data-credit="" class="card-info" x="18" y="284" font-size="8" fill="${ink}">\u00a9 OpenStreetMap</text>`

const RAIN = Array.from(
  { length: 34 },
  (_, i) => `M${(i * 67) % 320} ${60 + ((i * 97) % 230)}l-9 24`,
).join('')

/** What a design draws behind the player. */
function ground(
  design: Design,
  c: { ink: string; field: string; tint: string; base: string },
  city: string,
) {
  switch (design) {
    case 'home_ground':
      return `<g fill="none" stroke="${c.tint}" stroke-width="5"><circle cx="205" cy="272" r="62"/><path d="M-10 286L310 258"/></g>`
    case 'floodlights':
      return `<path d="M262 40L40 300H250Z" fill="${c.tint}" opacity=".6"/><path d="M270 40L150 300H330Z" fill="${c.tint}"/><g transform="translate(236 62) rotate(12)" fill="#ffe89a"><path d="M0 0H18V13H0ZM22 0H40V13H22ZM0 17H18V30H0ZM22 17H40V30H22Z"/></g>`
    case 'afternoon_sun':
      return `<circle cx="205" cy="190" r="104" fill="${c.field}"/><path d="M0 254L300 226M0 276L300 248" stroke="${c.base}" stroke-width="7"/>`
    case 'rainy_season':
      return `<path d="${RAIN}" stroke="${c.tint}" stroke-width="4.5" stroke-linecap="round"/><ellipse cx="210" cy="292" rx="86" ry="9" fill="${c.tint}"/>`
    case 'around_town':
      return `<svg x="-60" y="30" width="430" height="322" viewBox="0 0 1000 748" fill="${c.tint}" stroke="${c.base}" stroke-width="5">${city}</svg>`
    case 'hundred':
      return `<text class="card-big" x="-14" y="275" font-size="205" letter-spacing="-14" fill="${c.tint}">100</text>`
  }
}

export const placeTransform = (at: Place) =>
  `translate(${at.x.toFixed(2)} ${at.y.toFixed(2)}) scale(${at.scale.toFixed(5)})`

const collar = (accent: string) =>
  `<path d="${COLLAR}" fill="none" stroke="${accent}" stroke-width="11"/>`
const cut = (id: string) =>
  `<defs><clipPath id="${id}-cut"><path d="${SHAPE}"/></clipPath><clipPath id="${id}-win"><path d="${WINDOW}"/></clipPath></defs>`

/** Words into lines of a width. */
function wrap(text: string, size: number, room: number): string[] {
  const lines: string[] = []
  for (const word of text.split(' ')) {
    const last = lines.at(-1)
    if (last !== undefined && widthOf(`${last} ${word}`) * size * INFO <= room)
      lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  return lines
}

/** A sport's drawing; on a light ground it lies on a dark round. */
function mark(card: CardInput, sport: string, ground: string, x: number, y: number, size: number) {
  const round =
    contrast(ground, INK) >= WORDS
      ? `<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size * 0.58}" fill="${INK}"/>`
      : ''
  return `${round}<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 200 200">${card.art.mark(sport)}</svg>`
}

const info = (x: number, y: number, size: number, ink: string, text: string) =>
  `<text class="card-info" x="${x}" y="${y}" font-size="${size}" fill="${ink}">${escape(text)}</text>`

/** Where the name ends; the skills begin half a name's height under it at the least. */
const UNDER_NAME = 346

/**
 * The skills that have a number, evenly in one row or two, each number close to its label and well
 * clear of the next row; without any, a line that says how they come.
 */
function skills(card: CardInput, c: CardColours): string {
  const known = card.skills.filter((s): s is CardSkill & { score: number } => s.score !== null)
  if (known.length === 0)
    return wrap(card.hint, 16, 264)
      .map((line, i) => info(18, UNDER_NAME + 36 + i * 23, 16, c.fieldInk, line))
      .join('')
  const best = Math.max(...known.map((s) => s.score))
  const lead = known.findIndex((s) => s.score === best)
  const columns = known.length === 4 ? 2 : Math.min(3, known.length)
  const one = known.length <= 3
  const [number, label, first] = one ? [34, 17, 52] : [23, 14, 28]
  const wide = 264 / columns
  return known
    .map((s, i) => {
      const x = 19 + (i % columns) * wide
      const y = UNDER_NAME + first + Math.floor(i / columns) * 51
      return (
        info(x, y, number, i === lead ? c.best : c.fieldInk, String(s.score)) +
        info(x, y + label + 3, sizeFor(s.label, wide - 8, label), c.fieldInk, s.label)
      )
    })
    .join('')
}

export function cardFront(card: CardInput): string {
  const { photo, id } = card
  const c = coloursOf(card.design, card.sport, card.colour)
  const picture = photo
    ? `${photo.cutout ? `<circle cx="212" cy="176" r="86" fill="${c.field}"/>` : ''}<g clip-path="url(#${id}-win)"><g data-photo="" transform="${placeTransform(placeOf(photo, photo.position))}"><image href="${escape(photo.href)}" width="${photo.width}" height="${photo.height}" preserveAspectRatio="none"/></g></g>`
    : (card.figure ?? '')
  const name = card.name === null ? null : fitName(card.name, 264)
  const lines = name?.lines ?? []
  const names = lines
    .map(
      (line, i) =>
        `<text class="card-name" x="18" y="${lines.length === 1 ? 330 : 318 + i * 23}" font-size="${name!.size}" letter-spacing="-.4" fill="${c.fieldInk}">${escape(line)}</text>`,
    )
    .join('')
  return `${cut(id)}<g clip-path="url(#${id}-cut)"><rect width="300" height="480" fill="${c.base}"/>${ground(card.design, c, card.art.city)}${photo ? picture : ''}${photo ? `<path d="${COLUMN}" fill="${c.base}"/>` : ''}<path d="${FIELD}" fill="${c.field}"/>${photo ? '' : picture}${collar(c.accent)}<text class="card-num" x="16" y="146" font-size="${card.score === null ? 86 : 74}" letter-spacing="-4" fill="${c.ink}">${card.score ?? '?'}</text>${mark(card, card.sport, c.base, 18, 160, 50)}${card.design === 'around_town' ? CREDIT(c.ink) : ''}${card.position ? `<text class="card-info" x="18" y="234" font-size="${sizeFor(card.position, 88, 16.5)}" fill="${c.ink}">${escape(card.position)}</text>` : ''}${names}${skills(card, c)}</g>`
}

/** For the logo's own <svg> on a ground: its other text colour is `color`. */
export const logoStyle = (field: string, ink: string) =>
  // The orange shirt of the logo, or a shirt in the colour of the words where orange would be lost.
  contrast(field, SHIRT) >= 2 ? '' : ` style="--shirt:${ink};--sign:${field}"`
const SHIRT = '#fb5229'

export function cardBack(card: CardInput): string {
  const c = coloursOf(card.design, card.sport, card.colour)
  const [main, ...rest] = card.facts
  const large = main
    ? `<text class="card-name" x="22" y="152" font-size="${Math.min(78, 180 / widthOf(main.value))}" letter-spacing="-2" fill="${c.ink}">${escape(main.value)}</text>` +
      info(24, 176, sizeFor(main.label, 180, 18), c.ink, main.label)
    : ''
  const wide = 268 / Math.max(2, rest.length)
  const facts = rest
    .map(({ value, label }, i) => {
      const x = 24 + i * wide
      return (
        `<text class="card-name" x="${x}" y="226" font-size="${Math.min(29, (wide - 18) / widthOf(value))}" letter-spacing="-.5" fill="${c.ink}">${escape(value)}</text>` +
        info(x, 246, sizeFor(label, wide - 18, 15), c.ink, label)
      )
    })
    .join('')
  let y = rest.length > 0 ? 288 : 218
  const others = card.others
    .slice(0, 4)
    .map(
      ({ sport, count }, i) =>
        mark(card, sport, c.base, 24 + i * 66, y - 22, 28) +
        info(24 + i * 66 + 36, y - 1, 19, c.ink, count),
    )
    .join('')
  if (others) y += 36
  // The front has the first position already: with a note and other sports, the city is enough here.
  const said = card.note && others ? card.lines.slice(-1) : card.lines
  const words = said.map((line, i) => info(24, y + i * 21, sizeFor(line, 252, 16), c.ink, line))
  const from = y + said.length * 21 + (said.length > 0 ? 9 : 0)
  if (card.note)
    words.push(...wrap(card.note, 16, 252).map((l, i) => info(24, from + i * 21, 16, c.ink, l)))
  const id = `${card.id}-back`
  return `${cut(id)}<g clip-path="url(#${id}-cut)"><rect width="300" height="480" fill="${c.field}"/><path d="M0 0H300V372L0 398Z" fill="${c.base}"/>${collar(c.accent)}${large}${mark(card, card.sport, c.base, 212, 92, 64)}${facts}${others}${words.join('')}<svg x="62" y="409" width="176" height="36" viewBox="-24 -54 706 136" color="${c.fieldInk}"${logoStyle(c.field, c.fieldInk)}>${card.art.logo}</svg></g>`
}
