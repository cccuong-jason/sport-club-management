import type { Form } from './art'

/*
 * The pictures of the landing's story (ADR 0081; files cut by design/landing/build_story.py), with their sizes:
 * the browser keeps their room before they come, and picks the smaller one on a phone.
 */

/** Files never change under one name: what was drawn again has the next number. */
const AGAIN = new Set([
  'pitch-wide',
  'pitch-tall',
  'skill-pace',
  // As dark as they stand in the last section.
  ...['wave', 'dive', 'dash', 'lunge'].flatMap((who) => [`last-${who}`, `last-${who}-small`]),
])
const file = (name: string) => `/landing/${name}.v${AGAIN.has(name) ? 2 : 1}.webp`

export type Art = { src: string; srcSet?: string; width: number; height: number }

const art = (name: string, width: number, height: number, small?: number): Art => ({
  src: file(name),
  width,
  height,
  ...(small && { srcSet: `${file(`${name}-small`)} ${small}w, ${file(name)} ${width}w` }),
})

export const pitchPicture = (form: Form) => file(`pitch-${form}`)
export const nightPicture = (form: Form) => file(`night-${form}`)
/** Both pitches are seen from the same place. */
export const PITCH = { wide: { w: 1920, h: 1080 }, tall: { w: 936, h: 1600 } } as const

export const TEAM = art('team', 1600, 1120, 860)
/** Who fills the gap, each cut to their own box; styles/landing/team.css places them. */
export const YOU = { m: art('you-m', 323, 778), w: art('you-w', 300, 755) }
export const ON_CARD = { m: art('card-m', 460, 640), w: art('card-w', 460, 640) }
export const WAITING_SHIRT = art('waiting-shirt', 520, 539)
export const MATES = [1, 2, 3, 4].map((n) => art(`mate-${n}`, 276, 276))

export const placeArt = (sport: string) => art(`place-${sport.replace('_', '-')}`, 880, 800, 480)
export const KIT = {
  find: art('kit-find', 691, 760, 380),
  create: art('kit-create', 760, 745, 418),
  calendar: art('kit-calendar', 760, 740, 418),
  team: art('kit-team', 655, 760, 360),
} as const
/** A football player's six strengths as things (design/landing/blender/strengths.py). */
export const skillArt = (skill: string) => art(`skill-${skill}`, 192, 192)
/** From the back to the front. */
export const LAST = [
  { row: 'far', name: 'wave', ...art('last-wave', 329, 760, 181) },
  { row: 'far', name: 'dive', ...art('last-dive', 760, 418, 418) },
  { row: 'mid', name: 'dash', ...art('last-dash', 491, 760, 270) },
  { row: 'mid', name: 'lunge', ...art('last-lunge', 640, 760, 352) },
  { row: 'near', name: 'wheel', ...art('last-wheel', 377, 760, 207) },
  { row: 'near', name: 'leap', ...art('last-leap', 430, 760, 236) },
] as const

/** Photographs of venues, cut by design/landing/build_photos.py. Illustrations: none of them is a venue in our list. */
const photo = (name: string, height: number) => art(`photo-${name}`, 960, height, 640)
export const PHOTOS = {
  net: photo('net', 600),
  volley: photo('volley', 640),
  bad: photo('bad', 600),
  top: photo('top', 640),
  hoop: photo('hoop', 640),
  tennis: photo('tennis', 565),
  hall: photo('hall', 600),
  clay: photo('clay', 600),
  goal: photo('goal', 600),
  futsal: photo('futsal', 640),
  green: photo('green', 565),
  pickle: photo('pickle', 640),
} as const

/** A screen of this app, taken by e2e/landing-screens.ts from the seeded build. */
export const screenArt = (
  feature: keyof typeof KIT | 'home' | 'when' | 'card' | 'map',
  locale: string,
): Art => ({
  src: `/landing/screen-${feature}-${locale}.v2.webp`,
  width: 585,
  height: 1200,
})
