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
 * The card as SVG markup, front and back (ADR 0076). Text in, text out: the web puts it in an <svg>,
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
  mark: string
  city: string
  logo: string
}

export type CardSkill = {
  label: string
  /** Null where nobody chose it yet: the name stands alone. */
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
  facts: { value: string; label: string }[]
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
  `<text data-credit class="card-info" x="18" y="284" font-size="8" fill="${ink}">\u00a9 OpenStreetMap</text>`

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

export function cardFront(card: CardInput): string {
  const { photo, id } = card
  const c = coloursOf(card.design, card.sport, card.colour)
  const best = Math.max(...card.skills.map((s) => s.score ?? 0))
  const lead = card.skills.findIndex((s) => s.score !== null && s.score === best)
  const picture = photo
    ? `${photo.cutout ? `<circle cx="212" cy="176" r="86" fill="${c.field}"/>` : ''}<g clip-path="url(#${id}-win)"><g data-photo transform="${placeTransform(placeOf(photo, photo.position))}"><image href="${escape(photo.href)}" width="${photo.width}" height="${photo.height}" preserveAspectRatio="none"/></g></g>`
    : (card.figure ?? '')
  const name = card.name === null ? null : fitName(card.name, 264)
  const lines = name?.lines ?? []
  const names = lines
    .map(
      (line, i) =>
        `<text class="card-name" x="18" y="${lines.length === 1 ? 326 : 309 + i * 19}" font-size="${name!.size}" letter-spacing="-.4" fill="${c.fieldInk}">${escape(line)}</text>`,
    )
    .join('')
  const skills = card.skills
    .map(({ label, score }, i) => {
      const x = 20 + (i % 3) * 92
      const y = i < 3 ? 351 : 391
      const text = `<text class="card-info" x="${x}" y="${card.score === null ? y + 8 : y + 16}" font-size="${sizeFor(label, 86, 13.5)}" fill="${c.fieldInk}">${escape(label)}</text>`
      return score === null
        ? text
        : `<text class="card-info" x="${x}" y="${y}" font-size="22" fill="${i === lead ? c.best : c.fieldInk}">${score}</text>${text}`
    })
    .join('')
  const dark = c.ink !== c.fieldInk || c.base === '#e6ecd2'
  return `${cut(id)}<g clip-path="url(#${id}-cut)"><rect width="300" height="436" fill="${c.base}"/>${ground(card.design, c, card.art.city)}${photo ? picture : ''}${photo ? `<path d="${COLUMN}" fill="${c.base}"/>` : ''}<path d="${FIELD}" fill="${c.field}"/>${photo ? '' : picture}${collar(c.accent)}<text class="card-num" x="16" y="146" font-size="${card.score === null ? 86 : 74}" letter-spacing="-4" fill="${c.ink}">${card.score ?? '?'}</text>${dark ? `<circle cx="43" cy="185" r="29" fill="#17301f"/>` : ''}<svg x="18" y="160" width="50" height="50" viewBox="0 0 200 200">${card.art.mark}</svg>${card.design === 'around_town' ? CREDIT(c.ink) : ''}${card.position ? `<text class="card-info" x="18" y="234" font-size="${sizeFor(card.position, 88, 16.5)}" fill="${c.ink}">${escape(card.position)}</text>` : ''}${names}${skills}</g>`
}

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

export function cardBack(card: CardInput): string {
  const c = coloursOf(card.design, card.sport, card.colour)
  const facts = card.facts
    .map(({ value, label }, i) => {
      const y = i ? 154 + i * 58 : 148
      const size = i ? 38 : 76
      const x = 24 + widthOf(value) * size * 1.04 + 12
      return `<text class="card-name" x="24" y="${y}" font-size="${size}" letter-spacing="-1" fill="${c.ink}">${escape(value)}</text><text class="card-info" x="${Math.round(x)}" y="${y - 2}" font-size="${sizeFor(label, 280 - x, 17)}" fill="${c.ink}">${escape(label)}</text>`
    })
    .join('')
  const top = card.facts.length > 1 ? 262 : 196
  const note = card.note
    ? wrap(card.note, 17, 250)
        .map(
          (line, i) =>
            `<text class="card-info" x="24" y="${top + i * 23}" font-size="17" fill="${c.ink}">${escape(line)}</text>`,
        )
        .join('')
    : ''
  const id = `${card.id}-back`
  return `${cut(id)}<g clip-path="url(#${id}-cut)"><rect width="300" height="436" fill="${c.field}"/><path d="M0 0H300V330L0 356Z" fill="${c.base}"/>${collar(c.accent)}${facts}${note}<path d="M58 376H242V414L58 424Z" fill="#fbf6e6"/><svg x="72" y="381" width="156" height="34" viewBox="-24 -54 706 136" color="#17301f">${card.art.logo}</svg></g>`
}
