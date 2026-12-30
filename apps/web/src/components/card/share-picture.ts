import { CARD, CARD_VIEW, cardFront, coloursOf, contrast, CREAM, INK, logoStyle } from '@scm/card'
import type { CardView } from './art'

/*
 * The card as a real picture (ADR 0076), made on the device: the same markup as on the page, with
 * its drawings, faces of type and photo put inside, drawn on a canvas. No venue, area or time is on
 * it, for the card has none.
 */

export const SHAPES = {
  tall: { width: 1080, height: 1920, card: 800, top: 190 },
  square: { width: 1080, height: 1080, card: 570, top: 36 },
} as const
export type Shape = keyof typeof SHAPES

const text = async (path: string) => {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`${path}: ${res.status}`)
  return res.text()
}
const symbol = (file: string, id: string) =>
  new DOMParser().parseFromString(file, 'image/svg+xml').getElementById(id)?.innerHTML ?? ''

async function dataUrl(path: string): Promise<string> {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`Picture: ${res.status}`)
  const blob = await res.blob()
  return new Promise((done, fail) => {
    const reader = new FileReader()
    reader.onload = () => done(String(reader.result))
    reader.onerror = () => fail(reader.error ?? new Error('Picture'))
    reader.readAsDataURL(blob)
  })
}

/** The page's own rules for the card's faces of type, each file as data. */
async function fontRules(): Promise<string> {
  const rules = [...document.styleSheets].flatMap((sheet) => {
    try {
      return [...sheet.cssRules].filter((r): r is CSSFontFaceRule => r instanceof CSSFontFaceRule)
    } catch {
      return []
    }
  })
  const wanted = rules.filter((r) => {
    const family = r.style.getPropertyValue('font-family')
    const weight = r.style.getPropertyValue('font-weight')
    return /Nunito|Info Condensed/.test(family) && !/Fallback/.test(family) && weight !== '500'
  })
  const made = await Promise.all(
    wanted.map(async (r) => {
      const url = /url\(["']?([^"')]+)/.exec(r.style.getPropertyValue('src'))?.[1]
      if (!url) return ''
      const href = new URL(url, r.parentStyleSheet?.href ?? document.baseURI).href
      const range = r.style.getPropertyValue('unicode-range')
      return `@font-face{font-family:${r.style.getPropertyValue('font-family')};font-weight:${r.style.getPropertyValue('font-weight')};src:url(${await dataUrl(href)}) format('woff2');${range ? `unicode-range:${range}` : ''}}`
    }),
  )
  return made.join('')
}

const STYLE =
  ".card-num,.card-name,.card-big{font-family:Nunito,sans-serif;font-weight:900}.card-num{font-style:italic}.card-info{font-family:'Info Condensed',sans-serif;font-weight:600}"

const PAINT = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'opacity',
  'display',
  'visibility',
  'overflow',
] as const

/** A drawn figure takes its colours from the page's styles: they are written into it. */
function paint(figure: string): string {
  const box = document.createElement('div')
  box.className = 'pcard'
  box.style.cssText = 'position:fixed;left:-9999px;width:300px'
  box.innerHTML = `<svg viewBox="${CARD_VIEW}">${figure}</svg>`
  document.body.append(box)
  try {
    const svg = box.firstElementChild!
    for (const el of svg.querySelectorAll<SVGElement>('*')) {
      const style = getComputedStyle(el)
      const own = PAINT.map((p) => `${p}:${style.getPropertyValue(p)}`).join(';')
      el.setAttribute('data-own', own)
    }
    for (const el of svg.querySelectorAll('[data-own]')) {
      el.setAttribute('style', el.getAttribute('data-own')!)
      el.removeAttribute('data-own')
      el.removeAttribute('class')
    }
    return new XMLSerializer()
      .serializeToString(svg)
      .replace(/^<svg[^>]*>/, '')
      .replace(/<\/svg>$/, '')
  } finally {
    box.remove()
  }
}

export async function sharePicture(card: CardView, shape: Shape, withName: boolean): Promise<Blob> {
  const { width, height, card: size, top } = SHAPES[shape]
  const [marks, city, fonts, photo] = await Promise.all([
    text('/card/marks.svg'),
    card.design === 'around_town' ? text('/card/city.svg') : '',
    fontRules(),
    card.photo ? dataUrl(card.photo.href) : null,
  ])
  const logo = symbol(marks, 'logo')
  const front = cardFront({
    ...card,
    id: 'shared',
    name: withName ? card.name : null,
    figure: card.figure && paint(card.figure),
    photo: card.photo && photo ? { ...card.photo, href: photo } : null,
    art: { mark: (sport) => symbol(marks, sport), city: city && symbol(city, 'city'), logo },
  })
  const c = coloursOf(card.design, card.sport, card.colour)
  const tall = (size * CARD.height) / CARD.width
  // A plain ground the whole card stands out from, and the logo on a band of the card's own colour.
  const ground = contrast(c.base, CREAM) >= 1.6 ? CREAM : INK
  const foot = top + tall + 14
  const band = `<path d="M0 ${foot + 26}L${width} ${foot - 26}V${height}H0Z" fill="${c.field}"/>`
  const sign = `<svg x="${width / 2 - 170}" y="${foot + (shape === 'tall' ? 130 : 20)}" width="340" height="66" viewBox="-24 -54 706 136" color="${c.fieldInk}"${logoStyle(c.field, c.fieldInk)}>${logo}</svg>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>${fonts}${STYLE}</style><rect width="${width}" height="${height}" fill="${ground}"/>${band}<svg x="${(width - size) / 2}" y="${top}" width="${size}" height="${tall}" viewBox="${CARD_VIEW}">${front}</svg>${sign}</svg>`
  const href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = href
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    // Safari draws fonts and pictures inside an SVG only from the second time on.
    ctx.drawImage(image, 0, 0)
    await new Promise((done) => setTimeout(done, 60))
    ctx.drawImage(image, 0, 0)
    return await new Promise<Blob>((done, fail) =>
      canvas.toBlob((b) => (b ? done(b) : fail(new Error('No picture'))), 'image/png'),
    )
  } finally {
    URL.revokeObjectURL(href)
  }
}
